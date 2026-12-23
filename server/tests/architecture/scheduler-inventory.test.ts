import fs from 'fs';
import path from 'path';
import { REGISTERED_QUEUES } from '../../src/shared/queue';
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
      .map((file) => path.relative(srcDir, file));
    expect(dynamic.sort()).toEqual(['cli/queue-namespace-drain.ts', 'shared/queue.ts']);
  });
});
