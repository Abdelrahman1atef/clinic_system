import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * #672: every `npm ci` an image runs is bounded, and bounded twice.
 *
 * #341 put a wall in front of the install - `timeout -k 15 300 npm ci` - because npm's own `--fetch-retries`/`--fetch-timeout`
 * bound one request and not the install, and a registry that stops answering has to fail the step rather than hang it. The
 * wall was right; its count was not. On 2026-12-24 it fired on three trees with nothing wrong with them (#667's `build` at
 * 13:34, master's `publish` at 15:32 - job 159537716371, `build 6/10`, at 300.2s - and once more), and 300s is what this
 * registry needs on a slow day, so the install gets two attempts of 300s through `scripts/npm-ci-retry.sh` instead of one.
 *
 * This is the guard, and it is deliberately not a text search for one line. The cases below assert the properties that make
 * the change what it claims to be:
 *
 *   1. every install in every image goes through the script - a walk, not a list, so an image added tomorrow is checked the
 *      day it appears;
 *   2. the script bounds the install in one place and calls that place twice, with the same 300s wall, and only the wall's
 *      exit codes are retried - npm's own failure must fail on the first attempt;
 *   3. the second attempt announces itself and a build that only went green on it says so, so it can never read as a clean
 *      first pass;
 *   4. both attempts spent fails the build with the wall's code;
 *   5. one image's worst case still fits inside the e2e build phase's budget - the bound moved, so the phase budget had to;
 *   6. the rule is executed, not only read: `scripts/tests/npm-ci-retry.test.sh` runs here and in both workflows.
 *
 * The bites cases at the end mutate the script and a Dockerfile in memory, so each assertion above is shown to fail for the
 * reason it exists rather than passing because it matches anything.
 */
const repoRoot = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const RETRY_SCRIPT = 'scripts/npm-ci-retry.sh';
/** The api image's build context is `server/`, so it carries a copy of the script; a case below keeps the two identical. */
const API_COPY = 'server/scripts/npm-ci-retry.sh';
const SHELL_TEST = 'scripts/tests/npm-ci-retry.test.sh';
/** The numbers the change was argued with. The arithmetic below does not trust them: it reads the script (see DEFAULTS). */
const ATTEMPT_SECONDS = 300;
const KILL_GRACE_SECONDS = 15;

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.next', '.git', 'playwright-report', 'test-results']);

/** Every Dockerfile in the repository. A walk rather than a list: a named list is a guard that stops covering the file somebody adds. */
const dockerfiles = (root = repoRoot): string[] => {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (directory: string) => {
    // `realpathSync` rather than the dirent: a checkout can reach its own directories through a symlink, and a walk that
    // silently skips those finds one Dockerfile out of three and passes.
    const real = fs.realpathSync(directory);
    if (seen.has(real)) return;
    seen.add(real);
    for (const entry of fs.readdirSync(directory)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = path.join(directory, entry);
      const stat = fs.existsSync(full) ? fs.statSync(full) : null;
      if (stat?.isDirectory()) walk(full);
      else if (stat && !entry.includes('dockerignore') && (entry === 'Dockerfile' || entry.endsWith('.Dockerfile'))) found.push(full);
    }
  };
  walk(root);
  return found;
};

/** A Dockerfile as the builder reads it: a line ending in `\` continues the instruction, so it begins at the first of those lines. */
const instructions = (text: string): { line: number; text: string }[] => {
  const out: { line: number; text: string }[] = [];
  let buffer = '';
  let start = 0;
  text.split('\n').forEach((raw, index) => {
    const trimmed = raw.replace(/\s+$/, '');
    if (buffer === '') start = index + 1;
    buffer += buffer === '' ? trimmed.replace(/\\$/, '').trim() : ` ${trimmed.replace(/\\$/, '').trim()}`;
    if (trimmed.endsWith('\\')) return;
    out.push({ line: start, text: buffer });
    buffer = '';
  });
  if (buffer !== '') out.push({ line: start, text: buffer });
  return out;
};

type Install = { file: string; line: number; text: string };

/** Every RUN that installs from the registry, whatever wraps it. */
const installsIn = (file: string, text = fs.readFileSync(file, 'utf8')): Install[] =>
  instructions(text)
    .filter((entry) => /^RUN\b/.test(entry.text) && /\bnpm ci\b/.test(entry.text))
    .map((entry) => ({ file, line: entry.line, text: entry.text }));

let cachedInstalls: Install[] | null = null;
/** Every install in the repository, read once: eight cases below ask for the same walk, and the walk is the slow part. */
const allInstalls = (): Install[] => (cachedInstalls ??= dockerfiles().flatMap((file) => installsIn(file)));

const where = (install: { file: string; line: number }) => `${path.relative(repoRoot, install.file)}:${install.line}`;

/** The installs that do not go through the shared retry script - the shape this change replaced, or a bypass of it. */
const bypassing = (installs: Install[]): string[] =>
  installs.filter((install) => !/^RUN\s+npm-ci-retry\s+npm ci\b/.test(install.text)).map((install) => `${where(install)}: ${install.text}`);

/** The installs that lost the fetch flags #341 added. */
const withoutFetchFlags = (installs: Install[]): string[] =>
  installs
    .filter((install) => !install.text.includes('--fetch-retries=') || !install.text.includes('--fetch-timeout='))
    .map((install) => `${where(install)}: ${install.text}`);

/** The installs that set the script's own budget, which exists for the test and must never reach an image. */
const overridingBudget = (installs: Install[]): string[] =>
  installs.filter((install) => /NPM_CI_(ATTEMPT|KILL_GRACE)_SECONDS/.test(install.text)).map(where);

/** The one place the script bounds an attempt: both attempts go through it, so there is exactly one `timeout` line. */
const bounds = (script: string): number => (script.match(/timeout -k "\$kill_grace" "\$attempt_seconds" "\$@"/g) ?? []).length;

const buildPhaseBudgetSeconds = (text = read('e2e/phases.ts')): number => {
  const found = /^  'build the images': (\d+),$/m.exec(text);
  if (!found) throw new Error('e2e/phases.ts no longer budgets "build the images": point this case at the phase it became');
  return Number(found[1]);
};

/**
 * An image's worst case: each install can spend two attempts of the wall plus the kill grace, and an image's installs run one
 * after another inside the same phase. The reserve is the compile and the export that share the phase's budget.
 */
const RESERVE_SECONDS = 120;

/** The wall the script actually applies, read out of the script rather than restated here: a changed default has to move every
 *  outer bound this file checks, or the next person to raise the inner budget ships a stall with a green suite. */
const scriptDefaults = (text: string): { attemptSeconds: number; killGraceSeconds: number } => {
  const attempt = /NPM_CI_ATTEMPT_SECONDS:-(\d+)/.exec(text);
  const grace = /NPM_CI_KILL_GRACE_SECONDS:-(\d+)/.exec(text);
  if (!attempt || !grace) throw new Error('npm-ci-retry.sh no longer defaults its two bounds: point this case at what it became');
  return { attemptSeconds: Number(attempt[1]), killGraceSeconds: Number(grace[1]) };
};

const script = read(RETRY_SCRIPT);
const DEFAULTS = scriptDefaults(script);

const unfitImages = (
  installs: Install[],
  budget: number,
  { attemptSeconds, killGraceSeconds }: { attemptSeconds: number; killGraceSeconds: number } = DEFAULTS,
): string[] => {
  const perImage = new Map<string, number>();
  for (const install of installs) {
    const attempts = 2;
    perImage.set(install.file, (perImage.get(install.file) ?? 0) + attempts * (attemptSeconds + killGraceSeconds));
  }
  return [...perImage]
    .filter(([, total]) => total > budget - RESERVE_SECONDS)
    .map(([file, total]) => `${path.relative(repoRoot, file)}: ${total}s of install does not fit ${budget}s - ${RESERVE_SECONDS}s`);
};

/** The rehearsal's own bound on one build attempt of the backup image (`deploy/backup/rehearse-local.sh`). */
const rehearsalBuildTimeoutSeconds = (text = read('deploy/backup/rehearse-local.sh')): number => {
  const found = /REHEARSAL_BUILD_TIMEOUT:-(\d+)/.exec(text);
  if (!found) throw new Error('rehearse-local.sh no longer names a default build timeout: point this case at what it became');
  return Number(found[1]);
};

const backupImageInstalls = (): Install[] =>
  allInstalls().filter((install) => install.file === path.join(repoRoot, 'deploy/backup/Dockerfile'));

describe('every image install is bounded twice (#672)', () => {
  it('finds every install in every image', () => {
    const installs = allInstalls();
    // A walk that found nothing would pass silently, which is the failure mode this case exists for. The five today: the api
    // image's build and runtime stages, the web build, and the backup image's two stages. The brief that asked for this change
    // listed "four installs" by Dockerfile; the backup file installs in both of its stages, so the count is five.
    expect(installs.length).toBeGreaterThanOrEqual(5);
    const perFile = installs.reduce<Record<string, number>>((counts, install) => {
      const key = path.relative(repoRoot, install.file).split(path.sep).join('/');
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    }, {});
    expect(perFile).toMatchObject({ 'server/Dockerfile': 2, 'deploy/web.Dockerfile': 1, 'deploy/backup/Dockerfile': 2 });
  });

  it('sends every install through the shared retry script', () => {
    expect(bypassing(allInstalls())).toEqual([]);
  });

  it('keeps #341’s fetch flags on every install', () => {
    expect(withoutFetchFlags(allInstalls())).toEqual([]);
  });

  it('never overrides the script’s budget from an image', () => {
    expect(overridingBudget(allInstalls())).toEqual([]);
  });

  it('carries one script, and the api image’s copy is the same bytes', () => {
    // Two files, not three and not five: the api context is `server/`, the web and backup contexts are the repository root, and
    // a COPY cannot leave its context. The root file is the canonical one; the copy exists for that one context only.
    expect(fs.existsSync(path.join(repoRoot, API_COPY))).toBe(true);
    expect(fs.readFileSync(path.join(repoRoot, API_COPY), 'utf8')).toEqual(script);
  });

  it('bounds the install in one place, calls it twice, with the same 300s wall', () => {
    expect(script).toMatch(/NPM_CI_ATTEMPT_SECONDS:-300/);
    expect(script).toMatch(/NPM_CI_KILL_GRACE_SECONDS:-15/);
    // One `timeout` line inside `attempt()`, and both attempts go through it - a second, longer bound for the retry would make
    // "two attempts of 300s" a description of nothing.
    expect(bounds(script)).toBe(1);
    expect(script.match(/^attempt [12] "\$@"$/gm) ?? []).toEqual(['attempt 1 "$@"', 'attempt 2 "$@"']);
  });

  it('retries the wall and nothing else', () => {
    // 124 is `timeout` expiring, 137 the SIGKILL after -k, 143 a SIGTERM that reached the child. npm's own failure - a 404, a
    // bad lockfile, a failing postinstall - exits on the first attempt with its own code: a retry may cover a stall and may
    // never turn a real failure green.
    expect(script).toMatch(/case "\$1" in 124 \| 137 \| 143\) return 0/);
    expect(script).toMatch(/if ! stalled "\$code"; then[\s\S]*?exit "\$code"/);
    // And the wall's own code reaches the caller, so a build that spent both attempts fails rather than continues.
    expect(script).toMatch(/failing the build \(#672\)"\nexit "\$code"\n$/);
  });

  it('announces the second attempt, and a retry that succeeded reads as one', () => {
    expect(script).toMatch(/attempt 1 of 2, retrying once \(#672\)/);
    expect(script).toMatch(/only finished on the second attempt/);
    // The announcement comes before the attempt, not after it: a log that only says "succeeded on attempt 2" at the end
    // leaves the stall itself invisible.
    expect(script.indexOf('attempt 1 of 2, retrying once')).toBeLessThan(script.indexOf('attempt 2 "$@"'));
  });

  it('keeps every outer bound above the worst case of the image it wraps', () => {
    // Two callers bound a build of one of these images from outside, and both had to move with the install's own bound:
    //   - the e2e build phase wraps `docker compose build api web` (the api image installs in two stages: 1260s at worst);
    //   - the backup rehearsal wraps `docker build` of the backup image (two stages: 1260s at worst).
    // The CI job caps (the `build` job's 20 minutes, `publish`'s 30) are the same class and are #689: they are a CI-budget
    // decision, and this file would fail the moment they are fixed to the wrong side.
    expect(unfitImages(allInstalls(), buildPhaseBudgetSeconds())).toEqual([]);
    expect(backupImageInstalls()).toHaveLength(2);
    expect(unfitImages(backupImageInstalls(), rehearsalBuildTimeoutSeconds())).toEqual([]);
  });

  it('reads the wall out of the script, so a changed default moves the bounds that contain it', () => {
    expect(DEFAULTS).toEqual({ attemptSeconds: ATTEMPT_SECONDS, killGraceSeconds: KILL_GRACE_SECONDS });
  });

  it('runs the rule rather than only reading it', () => {
    const run = spawnSync('sh', [path.join(repoRoot, SHELL_TEST)], { encoding: 'utf8', env: { ...process.env, PATH: process.env.PATH ?? '' } });
    expect({ status: run.status, output: run.stdout.split('\n').filter((line) => line.includes('FAIL')) }).toEqual({ status: 0, output: [] });
    expect(run.stdout).toContain('all checks passed');
  });

  it('is wired into both workflows, before the images build', () => {
    for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/ci-main.yml']) {
      const text = read(workflow);
      const run = `run: sh ${SHELL_TEST}`;
      expect({ workflow, runs: text.includes(run) }).toEqual({ workflow, runs: true });
      // Before the first image build in that job: a rule that runs after the thing it protects has protected nothing.
      expect({ workflow, before: text.indexOf(run) < text.indexOf('file: server/Dockerfile') }).toEqual({ workflow, before: true });
    }
  });
});

describe('the install guard bites (#672)', () => {
  it('reports an install that bypasses the script, including the shape this change replaced', () => {
    const installs = allInstalls();
    const bypass = (text: string) => bypassing([{ file: path.join(repoRoot, 'server/Dockerfile'), line: 1, text }]);
    expect(bypass('RUN timeout -k 15 300 npm ci --fetch-retries=5 --fetch-timeout=120000')).toHaveLength(1);
    expect(bypass('RUN npm ci --fetch-retries=5 --fetch-timeout=120000')).toHaveLength(1);
    expect(bypass(installs[0].text)).toEqual([]);
  });

  it('reports a script that lost its second attempt, and one that bounds only once', () => {
    const single = script.replace(/attempt 2 "\$@"\n/, '');
    expect(single).not.toEqual(script);
    expect(single.match(/^attempt [12] "\$@"$/gm) ?? []).toEqual(['attempt 1 "$@"']);
    // The other shape of the same defect: the second attempt runs, but under its own longer wall.
    const longer = script.replace('timeout -k "$kill_grace" "$attempt_seconds" "$@"', 'timeout -k 15 900 "$@"');
    expect(bounds(longer)).toBe(0);
  });

  it('reports an image whose installs no longer fit the phase, at the budget this change replaced', () => {
    expect(unfitImages(allInstalls(), buildPhaseBudgetSeconds())).toEqual([]);
    // 900 was the single-attempt budget; two attempts per install do not fit it, which is why the budget moved with the bound.
    expect(unfitImages(allInstalls(), 900)).not.toEqual([]);
  });

  it('reports the rehearsal’s old 900, and every outer bound at once when the inner budget doubles', () => {
    // The bound the reviewer found still at 900 while the backup image's worst case had gone to 1260: at 900 the build is cut
    // mid-second-install, and the rehearsal's own retry then reads the guard's sentence and spends attempts three and four.
    expect(unfitImages(backupImageInstalls(), 900)).not.toEqual([]);
    expect(unfitImages(backupImageInstalls(), rehearsalBuildTimeoutSeconds())).toEqual([]);

    // One number changed in the script - the wall doubled - and both outer bounds stop containing the image, by name.
    const doubled = { attemptSeconds: DEFAULTS.attemptSeconds * 2, killGraceSeconds: DEFAULTS.killGraceSeconds };
    expect(unfitImages(backupImageInstalls(), rehearsalBuildTimeoutSeconds(), doubled)).not.toEqual([]);
    expect(unfitImages(allInstalls(), buildPhaseBudgetSeconds(), doubled)).not.toEqual([]);
  });

  it('reports an image that sets the script’s budget, and one that drops the fetch flags', () => {
    const withBudget = 'RUN NPM_CI_ATTEMPT_SECONDS=600 npm-ci-retry npm ci --fetch-retries=5 --fetch-timeout=120000';
    expect(overridingBudget([{ file: 'x', line: 1, text: withBudget }])).toHaveLength(1);
    expect(withoutFetchFlags([{ file: 'x', line: 1, text: 'RUN npm-ci-retry npm ci' }])).toHaveLength(1);
  });
});
