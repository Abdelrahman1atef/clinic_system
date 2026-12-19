import fs from 'fs';
import path from 'path';

/**
 * 079 (#289): a run that is killed must still leave per-spec durations behind.
 *
 * The local-profile e2e suite does not finish in its budget, and nothing has produced the numbers that would say whether every
 * spec is proportionally slower (a product fact on the profile a clinic runs) or one or two specs eat the budget (a defect).
 * The HTML report is written after the suite and its teardown, so a run killed at the step's cap leaves nothing - the artifact
 * step found no `playwright-report` at all.
 *
 * `e2e/progress-reporter.ts` appends one JSON record per test as it ends, under `test-results/`, which the e2e job already
 * uploads with `if: always()`. This guard keeps that property: the record is written per test and not at the end of the run,
 * and the artifact step collects it even when the run failed.
 */
const repoRoot = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const reporter = read('e2e/progress-reporter.ts');
const workflow = read('.github/workflows/ci.yml');

/** The `onTestEnd` body, so an assertion is about that method rather than about the file. */
const onTestEnd = (text: string): string => text.match(/onTestEnd\([\s\S]*?\n {2}\}/)?.[0] ?? '';

describe('the e2e run leaves per-spec results behind when it is killed (079 #289)', () => {
  it('appends a record per test, as the test ends', () => {
    const body = onTestEnd(reporter);
    expect(body).toContain('append({');
    expect(body).toContain('duration_ms');
    expect(body).toContain('status');
    expect(body).toContain('title');
  });

  it('writes the file under test-results, where the artifact step looks', () => {
    expect(/path\.join\('test-results', 'e2e-results\.jsonl'\)/.test(reporter)).toBe(true);
    expect(/e2e\/test-results/.test(workflow)).toBe(true);
    expect(/if: always\(\)[\s\S]*?path: \|[\s\S]*?e2e\/test-results/.test(workflow)).toBe(true);
  });

  it('never lets a failed write fail the suite', () => {
    expect(/catch[\s\S]*?could not append/.test(reporter)).toBe(true);
  });

  it('bites: a record written only at the end of the run is not a per-test record', () => {
    const mutated = reporter.replace(/append\(\{\n\s*event: 'end',/, 'void ({\n      event: \'end\',');
    expect(mutated).not.toEqual(reporter);
    expect(onTestEnd(mutated)).not.toContain('append({');
  });
});
