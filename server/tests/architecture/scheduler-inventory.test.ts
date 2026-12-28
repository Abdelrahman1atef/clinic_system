import fs from 'fs';
import path from 'path';
import { REGISTERED_QUEUES, queueName } from '../../src/shared/queue';
import { installationId } from '../../src/config/env';
import { RESPONSIBILITIES, RESPONSIBILITY_TABLE } from '../../src/shared/job-ownership';

/**
 * 079 WP-02 T121 (#530): the scheduler inventory, and the check that keeps it one.
 *
 * Two catalogues have to agree, and until now only one direction was guarded (`queue-registry.test.ts` proves every
 * `queueName('x')` call site is registered). These are the other three directions, which are the ones a new queue or a
 * renamed one slips through:
 *
 *   1. every registered queue has exactly one responsibility row - a queue with no owner is a scheduler nobody decided to run;
 *   2. every responsibility row names a registered queue - a row pointing at nothing is an owner of nothing;
 *   3. exactly one responsibility is not owned by a local installation, and it is `subscription-billing`, because §23 says
 *      "None" for a clinic there. A second `local_owns: false` would switch off clinic work by accident; zero would hand a
 *      clinic the platform's commercial authority.
 */
describe('scheduler inventory (079 T121)', () => {
  it('gives every registered queue exactly one responsibility', () => {
    const byQueue = RESPONSIBILITY_TABLE.map((row) => row.queue);
    expect(new Set(byQueue).size).toBe(byQueue.length);
    expect([...byQueue].sort()).toEqual([...REGISTERED_QUEUES].sort());
  });

  it('names a registered queue in every responsibility row, and a responsibility for every row', () => {
    const registered = new Set<string>(REGISTERED_QUEUES);
    const unknown = RESPONSIBILITY_TABLE.filter((row) => !registered.has(row.queue)).map((row) => row.queue);
    expect({ unknown }).toEqual({ unknown: [] });
    expect(RESPONSIBILITIES.length).toBe(RESPONSIBILITY_TABLE.length);
    expect(new Set(RESPONSIBILITY_TABLE.map((row) => row.responsibility)).size).toBe(RESPONSIBILITY_TABLE.length);
  });

  it('withholds exactly one responsibility from a local installation, and it is the commercial one', () => {
    const withheld = RESPONSIBILITY_TABLE.filter((row) => !row.local_owns).map((row) => row.responsibility);
    expect(withheld).toEqual(['subscription-billing']);
    // And the row says why in the plan's own words, so a reader does not have to find §23.
    expect(RESPONSIBILITY_TABLE.find((row) => row.responsibility === 'subscription-billing')?.local).toBe('None');
  });

  it('suffixes every queue with the installation id, and the suffix is not read from the environment', () => {
    // The property, first: the suffix IS the installation id, not merely "something that is not the bare base". `base-NODE_ENV`
    // satisfies "is not the base" and "starts with base-", so neither of those would fail on the regression §4.1 named.
    //
    // Read the two assertions together, because only one of them bites on the regression. This `toBe` pins the SHAPE: it can only
    // tell the two shapes apart where `INSTALLATION_ID` is set, because everywhere else - test, dev, hosted - `installationId`
    // resolves to the environment name and the correct and reverted code produce the same string. The source scan below is what
    // fails on the regression in every environment. Do not weaken the scan believing this line covers it.
    for (const base of REGISTERED_QUEUES) expect(queueName(base)).toBe(`${base}-${installationId}`);

    // The regression itself, asserted where it can be asserted in every environment. `not.toBe(base-NODE_ENV)` cannot be the
    // check: under test `installationId` IS the environment name by design (`queue-connection.ts`: the environment name for a
    // hosted or test run, the installation's own id for a local one), so in this suite the two are equal and that assertion
    // would fail on correct code. What makes the boundary hold is that the module never reads NODE_ENV at all, so that is what
    // is checked - and it fails the moment someone reintroduces the old shape.
    const connection = fs.readFileSync(path.resolve(__dirname, '../../src/shared/queue-connection.ts'), 'utf8');
    expect(connection).not.toMatch(/NODE_ENV/);
  });

  it('has a scheduler for every responsibility: each queue is created through the registry, never by a literal name', () => {
    const srcDir = path.resolve(__dirname, '../../src');
    const files = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
    // A queue built from a variable would escape `queue-registry.test.ts`'s `queueName('...')` scan, so this is the list of files
    // that are allowed to do it. Both are legitimate and both are reviewed: `shared/queue.ts` IS the facade (every caller passes
    // a registered base), and `cli/queue-namespace-drain.ts` takes the base it drains as an argument. A third file appearing here
    // means a queue name is no longer visible to either guard.
    const dynamic = files(srcDir)
      .filter((file) => /queueName\(\s*[^')\s]/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(srcDir, file).split(path.sep).join('/'));
    expect(dynamic.sort()).toEqual(['cli/queue-namespace-drain.ts', 'shared/queue.ts']);

    // The other way out, which the scan above cannot see: a string literal handed straight to a factory that adds no suffix.
    // `createQueue('audit')` creates a queue called `audit` on every installation, and it is invisible to this scan AND to
    // `queue-registry.test.ts` (which only reads `queueName('...')`). No such call exists today; this is the case that keeps
    // it that way.
    const literalFactories = files(srcDir).flatMap((file) => {
      const text = fs.readFileSync(file, 'utf8');
      // The generic parameter is part of the idiom: nine of the twelve modules write `createQueue<Record<string, unknown>>(...)`,
      // so the pattern has to span a NESTED generic. `[^>]*` stops at the first `>`, which matches a simple type and misses exactly
      // the form a future author would copy. `[^()\n]*` inside the brackets spans nesting without crossing the call's own paren.
      return [...text.matchAll(/\b(createQueue|createWorker|bullQueue|bullWorker)\s*(?:<[^()\n]*>)?\s*\(\s*['"`]/g)].map((m) => `${path.relative(srcDir, file)}: ${m[1]}`);
    });
    expect({ literalFactories }).toEqual({ literalFactories: [] });
  });
});
