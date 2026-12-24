import fs from 'fs';
import path from 'path';

/**
 * #689: the caps are a chain, and no cap may be the thing that fires.
 *
 * There are two kinds of limit here and they bound different things. Inside the run: each phase's own budget in
 * `e2e/phases.ts` (a stuck phase fails by name) and Playwright's `globalTimeout` (a whole run that will not end writes its
 * report and stops). On the platform: each step's `timeout-minutes` and each job's. A limit is only doing its job if the
 * limit inside it has already had its say, so the order has to hold across both kinds:
 *
 *   phase budget  <  globalTimeout  <  suite step cap  <  e2e job cap
 *   the images' worst case  <  the `build` job cap, and  <  the `publish` job cap
 *
 * Before this change the order was inverted in two places: 3060s of phase budgets under a 30-minute `globalTimeout`, and
 * three images at 3150s under a 20-minute `build` job. Both surfaced as a `cancelled` job or a lost report rather than as
 * the phase or the install that was slow.
 *
 * The cases assert the relationships and never the numbers, so a phase added later moves the sum and fails here instead of
 * passing because today's numbers are still the ones typed in. Every case reports through a list of sentences naming the
 * bound that broke, so a red run says which relationship failed and by how much - `bites` moves one number at a time to
 * show each of them.
 *
 * js-yaml ships with Jest (istanbul's config loader); it is read here only to parse the workflows.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

type Step = { name?: string; id?: string; uses?: string; run?: string; 'timeout-minutes'?: number };
type Job = { 'timeout-minutes'?: number; steps: Step[] };
type Workflow = { jobs: Record<string, Job> };

const repoRoot = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const WORKFLOWS = ['.github/workflows/ci.yml', '.github/workflows/ci-main.yml'] as const;

/** The phase budgets, as `e2e/phases.ts` declares them. */
const phaseBudgets = (text = read('e2e/phases.ts')): number[] => [...text.matchAll(/^  '[^']+': (\d+),$/gm)].map((m) => Number(m[1]));

/** Playwright's own bound on a whole run, in seconds. */
const globalTimeout = (text = read('e2e/playwright.config.ts')): number => {
  const found = /globalTimeout: (\d+) \* 60_000/.exec(text);
  if (!found) throw new Error('playwright.config.ts no longer declares globalTimeout as `<minutes> * 60_000`: point this case at what it became');
  return Number(found[1]) * 60;
};

const parse = (file: string, text?: string): Workflow => yaml.safeLoad(text ?? read(file)) as Workflow;

const cap = (value: number | undefined, what: string): number => {
  if (typeof value !== 'number' || value <= 0) throw new Error(`${what} carries no positive timeout-minutes`);
  return value * 60;
};

/** A step's cap by the command it runs, found by the command rather than by its position. */
const stepCap = (job: Job, command: RegExp, what: string): number => {
  const step = job.steps.find((candidate) => command.test(candidate.run ?? ''));
  if (!step) throw new Error(`no step runs ${command} in ${what}: point this case at what it became`);
  return cap(step['timeout-minutes'], `the ${what} step running ${command}`);
};

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.next', '.git', 'playwright-report', 'test-results']);

/** Every Dockerfile in the repository - a walk, not a list, so an image added tomorrow counts the day it appears. */
const dockerfiles = (root = repoRoot): string[] => {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (directory: string) => {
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

/** Every install in every image, counted from the files. */
const installsPerFile = (): { file: string; installs: number }[] =>
  dockerfiles().map((file) => ({
    file: path.relative(repoRoot, file).split(path.sep).join('/'),
    installs: (fs.readFileSync(file, 'utf8').match(/npm-ci-retry npm ci/g) ?? []).length,
  }));

/**
 * The three images' worst case, in seconds: every install in every Dockerfile, two attempts each, under the wall the retry
 * script applies. Read from the files rather than restated, so a second install or a longer wall moves this number.
 */
const imagesWorstCase = (): number => {
  const wall = /NPM_CI_ATTEMPT_SECONDS:-(\d+)/.exec(read('scripts/npm-ci-retry.sh'));
  const grace = /NPM_CI_KILL_GRACE_SECONDS:-(\d+)/.exec(read('scripts/npm-ci-retry.sh'));
  if (!wall || !grace) throw new Error('scripts/npm-ci-retry.sh no longer defaults its two bounds');
  const perInstall = 2 * (Number(wall[1]) + Number(grace[1]));
  return installsPerFile().reduce((total, entry) => total + entry.installs * perInstall, 0);
};


/**
 * What a job needs on top of its longest work: the caps of its other steps, read from the job itself. No hand-typed reserve,
 * so a step that grows moves this number, and a step with no cap at all shows up as a job whose cap is smaller than its work.
 */
const otherStepCaps = (job: Job, longest: RegExp): number =>
  job.steps
    .filter((step) => !longest.test(step.run ?? '') && !longest.test(step.uses ?? ''))
    .reduce((total, step) => total + (typeof step['timeout-minutes'] === 'number' ? step['timeout-minutes'] * 60 : 0), 0);

/** The inside chain, as the sentences that say which link is broken. */
const chainProblems = (phases: number[], timeout: number, step: number, job: number): string[] => {
  const problems: string[] = [];
  const total = phases.reduce((sum, budget) => sum + budget, 0);
  if (timeout <= total) problems.push(`globalTimeout ${timeout}s does not clear the phase budgets ${total}s`);
  if (step <= timeout) problems.push(`the suite step ${step}s does not clear globalTimeout ${timeout}s`);
  if (job <= step) problems.push(`the e2e job ${job}s does not clear its suite step ${step}s`);
  return problems;
};

/** One workflow's e2e job, read and checked against the bounds inside it. */
const e2eProblems = (file: string): string[] => {
  const job = parse(file).jobs.e2e;
  const step = stepCap(job, /\bnpx playwright test\b/, `${file} e2e`);
  const jobCap = cap(job['timeout-minutes'], `${file} e2e job`);
  const steps =
    stepCap(job, /^npm ci$/, `${file} e2e`) + stepCap(job, /npx playwright install/, `${file} e2e`) + step;
  const problems = chainProblems(phaseBudgets(), globalTimeout(), step, jobCap).map((problem) => `${file}: ${problem}`);
  if (jobCap <= steps) problems.push(`${file}: the e2e job ${jobCap}s does not clear the sum of its step caps ${steps}s`);
  return problems;
};

/**
 * The jobs that build the images. Every step carries a cap of its own except the image builds, whose bound is the images'
 * worst case itself (`imagesWorstCase`), and the job cap clears the worst case plus the caps of everything else. A step with
 * no cap is a step that can sit for the job's whole budget, which is the defect this file exists for.
 */
const IMAGE_BUILD_STEP = /docker\/build-push-action/;
const imageProblems = (): string[] => {
  const worst = imagesWorstCase();
  const problems: string[] = [];
  for (const [file, job] of [
    ['.github/workflows/ci.yml', 'build'],
    ['.github/workflows/ci-main.yml', 'build'],
    ['.github/workflows/ci-main.yml', 'publish'],
  ] as const) {
    const definition = parse(file).jobs[job];
    const seconds = cap(definition['timeout-minutes'], `${file} ${job}`);
    const uncapped = definition.steps
      .filter((step) => !IMAGE_BUILD_STEP.test(step.uses ?? '') && typeof step['timeout-minutes'] !== 'number')
      .map((step) => step.name ?? step.uses ?? step.run ?? 'a step');
    if (uncapped.length) problems.push(`${file}: the ${job} job has steps with no cap of their own: ${uncapped.join(', ')}`);
    const other = otherStepCaps(definition, IMAGE_BUILD_STEP);
    if (seconds <= worst + other) problems.push(`${file}: the ${job} job ${seconds}s does not clear the images' ${worst}s + its other steps' ${other}s`);
  }
  return problems;
};

/**
 * The drill's job. Its own work cannot be summed the way the images' can - the rehearsal's bound is per docker call, not per
 * stage (see the PR body) - so what is asserted is what makes the cap safe: every step carries a cap, the job is above their
 * sum, and the rehearsal step clears the image build it starts with, retry included.
 */
const drillProblems = (): string[] => {
  const problems: string[] = [];
  const build = Number(/REHEARSAL_BUILD_TIMEOUT:-(\d+)/.exec(read('deploy/backup/rehearse-local.sh'))?.[1]);
  if (!(build > 0)) throw new Error('rehearse-local.sh no longer defaults its build timeout: point this case at what it became');
  for (const file of WORKFLOWS) {
    const job = parse(file).jobs['backup-restore'];
    if (!job) continue;
    const jobCap = cap(job['timeout-minutes'], `${file} backup-restore`);
    const uncapped = job.steps.filter((step) => typeof step['timeout-minutes'] !== 'number').map((step) => step.name ?? step.uses ?? 'a step');
    if (uncapped.length) problems.push(`${file}: backup-restore has steps with no cap of their own: ${uncapped.join(', ')}`);
    const steps = job.steps.reduce((total, step) => total + (typeof step['timeout-minutes'] === 'number' ? step['timeout-minutes'] * 60 : 0), 0);
    if (jobCap <= steps) problems.push(`${file}: the backup-restore job ${jobCap}s does not clear the sum of its step caps ${steps}s`);
    const rehearsal = stepCap(job, /rehearse-local\.sh/, `${file} backup-restore`);
    if (rehearsal <= 2 * build) problems.push(`${file}: the rehearsal step ${rehearsal}s does not clear its own image build 2 x ${build}s`);
  }
  return problems;
};

describe('the CI caps are a chain, and none of them is the thing that fires (#689)', () => {
  it('finds the phase budgets it is ordering, and every one of them is a positive bound', () => {
    const budgets = phaseBudgets();
    // A sum over nothing is zero, and zero clears every comparison below: the failure this case exists for.
    expect(budgets.length).toBeGreaterThanOrEqual(6);
    expect(budgets.filter((budget) => !(budget > 0))).toEqual([]);
  });

  it('finds the three images’ installs, so the worst case below is not a sum over nothing', () => {
    // Five installs in three files: the api image's two stages, the web build, the backup image's two stages.
    const withInstalls = installsPerFile()
      .filter((entry) => entry.installs > 0)
      .map((entry) => [entry.file, entry.installs]);
    expect(withInstalls.sort()).toEqual([
      ['deploy/backup/Dockerfile', 2],
      ['deploy/web.Dockerfile', 1],
      ['server/Dockerfile', 2],
    ]);
    expect(imagesWorstCase()).toBeGreaterThan(0);
  });

  it('orders the inside chain: phase budgets < globalTimeout < suite step < e2e job', () => {
    for (const file of WORKFLOWS) expect({ file, problems: e2eProblems(file) }).toEqual({ file, problems: [] });
  });

  it('orders the platform chain: the images’ worst case fits inside every image-building job', () => {
    expect(imageProblems()).toEqual([]);
  });

  it('orders the drill: every step capped, the job above their sum, the step above the build it starts with', () => {
    expect(drillProblems()).toEqual([]);
  });
});

describe('the chain bites (#689)', () => {
  it('reports the inversion this change replaced: 51 minutes of phases under a 30-minute global timeout', () => {
    const budgets = phaseBudgets();
    const step = stepCap(parse('.github/workflows/ci.yml').jobs.e2e, /\bnpx playwright test\b/, 'ci.yml e2e');
    const job = cap(parse('.github/workflows/ci.yml').jobs.e2e['timeout-minutes'], 'ci.yml e2e job');
    expect(chainProblems(budgets, globalTimeout(), step, job)).toEqual([]);
    expect(chainProblems(budgets, 30 * 60, step, job)).toEqual([`globalTimeout 1800s does not clear the phase budgets ${budgets.reduce((a, b) => a + b, 0)}s`]);
    // And the other order inside the same chain: a suite step shorter than the timeout it sits under.
    expect(chainProblems(budgets, globalTimeout(), 20 * 60, job)).toEqual(['the suite step 1200s does not clear globalTimeout 3900s']);
    expect(chainProblems(budgets, globalTimeout(), step, 30 * 60)).toEqual([`the e2e job 1800s does not clear its suite step ${step}s`]);
  });

  it('reports the 20 minutes the build job carried, against the images’ 3150s plus its own steps', () => {
    const build = parse('.github/workflows/ci.yml').jobs.build;
    const worst = imagesWorstCase();
    const other = otherStepCaps(build, /docker\/build-push-action/);
    expect(worst + other > 20 * 60).toBe(true);
    expect(worst + other <= cap(build['timeout-minutes'], 'build')).toBe(true);
  });

  it('reports a phase added without moving the timeout, which is the change this case exists to catch', () => {
    const budgets = phaseBudgets();
    const step = stepCap(parse('.github/workflows/ci.yml').jobs.e2e, /\bnpx playwright test\b/, 'ci.yml e2e');
    const job = cap(parse('.github/workflows/ci.yml').jobs.e2e['timeout-minutes'], 'ci.yml e2e job');
    expect(chainProblems(budgets, globalTimeout(), step, job)).toEqual([]);
    const grown = [...budgets, 1200];
    expect(chainProblems(grown, globalTimeout(), step, job)).toEqual([
      `globalTimeout ${globalTimeout()}s does not clear the phase budgets ${budgets.reduce((a, b) => a + b, 0) + 1200}s`,
    ]);
  });
});
