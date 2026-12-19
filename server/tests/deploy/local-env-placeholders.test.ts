import fs from 'fs';
import path from 'path';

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

const startScript = fs.readFileSync(START, 'utf8');
const example = fs.readFileSync(EXAMPLE, 'utf8');
const doc = fs.readFileSync(DOC, 'utf8');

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
