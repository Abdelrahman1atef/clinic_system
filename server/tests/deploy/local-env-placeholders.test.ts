import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

/**
 * 079 (#270): a new required secret was added to the examples and to CI, and not to the three paths a real install takes - the installer, the restore and the
 * docs. The class is "the example file grew a placeholder and nothing that consumes the example knew", so this test consumes the example the way the installer
 * does: it applies `deploy/local/start.sh`'s own sed rules to `deploy/env.local.example` and asserts nothing placeholder-shaped survives.
 *
 * That is what makes it fail for the *next* secret rather than for this one: a variable added to the example without a rule in the installer turns this red,
 * whether or not anybody remembers to add it to the docs.
 */
const ROOT = path.resolve(__dirname, '../../..');
const START = path.join(ROOT, 'deploy/local/start.sh');
const EXAMPLE = path.join(ROOT, 'deploy/env.local.example');
const DOC = path.join(ROOT, 'docs/operations/deployment.md');
const PRODUCTION_EXAMPLE = path.join(ROOT, 'deploy/env.production.example');
const RESTORE = path.join(ROOT, 'deploy/backup/restore.sh');

const startScript = fs.readFileSync(START, 'utf8');
const example = fs.readFileSync(EXAMPLE, 'utf8');
const doc = fs.readFileSync(DOC, 'utf8');
const productionExample = fs.readFileSync(PRODUCTION_EXAMPLE, 'utf8');

/** The `-e "s|pattern|replacement|"` expressions the installer runs over the example, in the order it runs them. */
const installerRules = (): Array<{ pattern: RegExp; replacement: string }> =>
  // `m`, because every rule is anchored with `^` and the installer rewrites the file line by line; without it the anchors only match the first line.
  [...startScript.matchAll(/-e "s\|([^|]*)\|([^|]*)\|"/g)].map((m) => ({ pattern: new RegExp(m[1], 'gm'), replacement: m[2] }));

/** The example as the installer writes it. */
const installed = (): string => installerRules().reduce((file, rule) => file.replace(rule.pattern, rule.replacement), example);

/** Assignments whose value still holds the placeholder. Comments are stripped: the file's own header names it on purpose. */
const survivingPlaceholders = (file: string): string[] =>
  file
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .filter((line) => /^[A-Z0-9_]+=.*GENERATE_ME/.test(line))
    .map((line) => line.split('=')[0]);

describe('the local installer replaces every placeholder the example ships (#270)', () => {
  it('reads the installer\'s rules, so a change to how it writes the file cannot make this pass by accident', () => {
    const rules = installerRules();
    expect(rules.length).toBeGreaterThanOrEqual(8);
    // A rule the test cannot parse would be a rule the installer still runs and this test would miss - assert the shape it depends on.
    expect(startScript).toMatch(/sed -e "s\|\^POSTGRES_PASSWORD=/);
  });

  it('leaves no GENERATE_ME in any assignment', () => {
    expect(survivingPlaceholders(installed())).toEqual([]);
  });

  it('the store password is one of the secrets it generates, in both places it appears', () => {
    const out = installed();
    const store = /^DB_STORE_PASSWORD=(.+)$/m.exec(out)?.[1];
    expect(store).toBeDefined();
    expect(store).not.toBe('GENERATE_ME');
    // The URL must carry the same value, or the API connects with a password the role does not have.
    expect(out).toContain(`app_session_store:${store}@`);
  });
});

describe('the deployment doc lists the database secrets the example ships (#270)', () => {
  it('every database variable in the example is named in the doc', () => {
    const variables = example
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
      .filter((name): name is string => !!name && (name.startsWith('DATABASE_') || name.startsWith('DB_')));
    expect(variables.length).toBeGreaterThan(3);
    expect(variables.filter((name) => !doc.includes(name))).toEqual([]);
  });
});

/**
 * The production example is the other half of the same class, and the installer never touches it: an operator copies it and fills `REPLACE_ME` by hand, so a
 * required secret deleted from it is a secret that operator never knows to set - silently, with a green suite, because nothing reads that file.
 */
const REQUIRED_IN_PRODUCTION = [
  'DB_APP_PASSWORD',
  'DB_BYPASS_PASSWORD',
  'DB_STORE_PASSWORD',
  'DATABASE_URL',
  'DATABASE_BYPASS_URL',
  'DATABASE_MIGRATION_URL',
  'DATABASE_SESSION_STORE_URL',
];

describe('the production example ships every required database secret (#270)', () => {
  const assignment = (name: string): string | undefined =>
    new RegExp(`^${name}=(.*)$`, 'm').exec(productionExample)?.[1];

  it('lists each one, with a placeholder the operator has to fill', () => {
    const missing = REQUIRED_IN_PRODUCTION.filter((name) => assignment(name) === undefined);
    expect(missing).toEqual([]); // deleting a required line is the failure this catches
    const unfilled = REQUIRED_IN_PRODUCTION.filter((name) => !(assignment(name) ?? '').includes('REPLACE_ME'));
    expect(unfilled).toEqual([]); // and a value that looks settled would be shipped as if it were a real secret
  });
});

/**
 * `restore.sh` rebuilds the roles on the recovered copy, and a login role with no password is a role nothing can use. This runs the script with one password
 * missing at a time and asserts it refuses **before** it touches anything - the checks sit above the first tool call, so a real refusal is what comes back.
 */
describe('restore.sh refuses without each role password (#270)', () => {
  const run = (overrides: Record<string, string>) => {
    const key = path.join(os.tmpdir(), `restore-key-${process.pid}.txt`);
    fs.writeFileSync(key, 'AGE-SECRET-KEY-TEST');
    // The three are deleted from the inherited environment first: a developer or runner that exports one of them would otherwise satisfy the check the case is
    // about, and the case would pass without testing anything. Only what each case passes in exists.
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of ['DB_APP_PASSWORD', 'DB_BYPASS_PASSWORD', 'DB_STORE_PASSWORD']) delete env[name];
    const result = spawnSync(
      'bash',
      [RESTORE, path.join(os.tmpdir(), 'no-such-dump.age'), '--key', key, '--target', 'postgresql://postgres@127.0.0.1:1/x', '--operator', 'test', '--reason', 'test'],
      { env: { ...env, ...overrides }, encoding: 'utf8' },
    );
    fs.rmSync(key, { force: true });
    return { status: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  };

  it('refuses when DB_APP_PASSWORD is missing', () => {
    const { status, out } = run({ DB_BYPASS_PASSWORD: 'b', DB_STORE_PASSWORD: 's' });
    expect({ status, named: out.includes('DB_APP_PASSWORD is required') }).toEqual({ status: 1, named: true });
  });

  it('refuses when DB_BYPASS_PASSWORD is missing', () => {
    const { status, out } = run({ DB_APP_PASSWORD: 'a', DB_STORE_PASSWORD: 's' });
    expect({ status, named: out.includes('DB_BYPASS_PASSWORD is required') }).toEqual({ status: 1, named: true });
  });

  it('refuses when DB_STORE_PASSWORD is missing', () => {
    const { status, out } = run({ DB_APP_PASSWORD: 'a', DB_BYPASS_PASSWORD: 'b' });
    expect({ status, named: out.includes('DB_STORE_PASSWORD is required') }).toEqual({ status: 1, named: true });
  });
});

/**
 * 079 (#272): the four store flags are what make "the local profile runs no Redis" a fact about an installation rather than a fact about the tests. The example is
 * what an operator's `deploy/.env` is built from, so a flag missing here is a clinic that still needs a second service on its request path.
 */
describe('the local example runs the local profile (#272)', () => {
  const value = (name: string): string | undefined => new RegExp(`^${name}=(.*)$`, 'm').exec(example)?.[1];

  it('sets all five store flags to the local values', () => {
    expect({
      session: value('SESSION_STORE'),
      limiter: value('LIMITER_STORE'),
      challenge: value('CHALLENGE_STORE'),
      queue: value('QUEUE_DRIVER'),
      cache: value('CACHE_STORE'),
    }).toEqual({ session: 'postgres', limiter: 'postgres', challenge: 'postgres', queue: 'postgres', cache: 'none' });
  });

  it('and the deployment doc names every one of them', () => {
    const flags = ['SESSION_STORE', 'LIMITER_STORE', 'CHALLENGE_STORE', 'QUEUE_DRIVER', 'CACHE_STORE'];
    expect(flags.filter((name) => !doc.includes(name))).toEqual([]);
  });
});
