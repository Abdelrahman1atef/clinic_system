import fs from 'fs';
import path from 'path';

/**
 * 079 (#278): the e2e setup names the phase it is in, and no docker call is unbounded.
 *
 * On 2026-12-18 the `e2e` job was killed at its 33-minute cap and its log held nothing between `bootstrap complete` and the
 * kill - no spec, no phase, nothing to attribute 32 minutes to. The fix is in `e2e/phases.ts` and `e2e/global-setup.ts`; this
 * is the guard that keeps it there, because the setup cannot be run in this suite (it needs Docker, the built images and a
 * Playwright install) and a phase that quietly stops being announced would only show up in the next incident.
 *
 * What it asserts, and why each one is the property rather than a shape:
 *   1. every `execFileSync('docker' ...)` carries a `timeout` - a stalled daemon fails the phase instead of the job;
 *   2. the signal handler is installed, so a kill says which phase it interrupted;
 *   3. each setup step is inside `phase(...)`, and every phase the setup names has a budget;
 *   4. the phase helper reports the phase's own name on timeout.
 */
const repoRoot = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const setup = read('e2e/global-setup.ts');
const phases = read('e2e/phases.ts');

/** Every `execFileSync(` call, with the options object that follows it, so a missing `timeout` is visible. */
const dockerExecCalls = (text: string): { line: number; options: string }[] => {
  const lines = text.split('\n');
  const calls: { line: number; options: string }[] = [];
  lines.forEach((line, index) => {
    if (!/execFileSync\(/.test(line)) return;
    calls.push({ line: index + 1, options: lines.slice(index, index + 12).join('\n') });
  });
  return calls;
};

const unboundedExec = (text: string) => dockerExecCalls(text).filter((call) => !/timeout:/.test(call.options)).map((call) => call.line);

const phaseNames = (text: string) => [...text.matchAll(/await phase\('([^']+)'/g)].map((m) => m[1]);
const budgetNames = (text: string) => [...text.matchAll(/^  '([^']+)': \d+,$/gm)].map((m) => m[1]);

describe('the e2e setup names its phases and bounds its docker calls (079 #278)', () => {
  it('bounds every docker call with a timeout', () => {
    expect(dockerExecCalls(setup).length).toBeGreaterThanOrEqual(4);
    expect(unboundedExec(setup)).toEqual([]);
  });

  it('installs the signal handler that says which phase a kill interrupted', () => {
    expect(/installPhaseSignalHandlers\(\);/.test(setup)).toBe(true);
    expect(/process\.once\(signal,/.test(phases)).toBe(true);
    expect(/during phase: \$\{current/.test(phases)).toBe(true);
  });

  it('announces every setup step, and budgets every phase it names', () => {
    const used = phaseNames(setup);
    expect(used.length).toBeGreaterThanOrEqual(6);
    const budgeted = budgetNames(phases);
    expect(budgeted.length).toBeGreaterThanOrEqual(6);
    expect(used.filter((name) => !budgeted.includes(name))).toEqual([]);
    // The other direction: a budget nothing uses is a phase that was renamed and left behind.
    expect(budgeted.filter((name) => !used.includes(name))).toEqual([]);
  });

  it('fails a phase by name when its budget runs out', () => {
    expect(/timed out after/.test(phases)).toBe(true);
    expect(/phase "\$\{name\}"/.test(phases)).toBe(true);
  });

  it('bites: a docker call with no timeout is reported', () => {
    const mutated = setup.replace("      timeout: budgetMs(options.budgetFor ?? 'start the stack'),\n", '');
    expect(mutated).not.toEqual(setup);
    expect(unboundedExec(mutated).length).toBeGreaterThan(0);
  });

  it('bites: a step taken outside a phase is reported', () => {
    // Matched as a shape rather than as one exact line: #341 changed what the build phase calls (`buildImages`, which retries once when the bounded
    // install reports a stalled registry), and an anchor spelled out in full turned this mutation into a no-op that still passed as a "bite".
    const mutated = setup.replace(/await phase\('build the images', \(\) => [^\n]+\);/, "buildImages(['build', 'api', 'web']);");
    expect(mutated).not.toEqual(setup);
    const used = phaseNames(mutated);
    expect(budgetNames(phases).filter((name) => !used.includes(name))).toEqual(['build the images']);
  });
});
