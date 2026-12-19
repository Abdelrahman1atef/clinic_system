import fs from 'node:fs';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test';

/**
 * #288: the spec that is running, printed when it starts rather than when it ends.
 *
 * Three `e2e` failures in one night arrived without evidence, and the third was the worst: the step was killed at its 33-minute timeout and the log carried
 * nothing at all between `bootstrap complete` and the kill - not a spec name, not a failure, not the run header. Playwright's own reporters print as tests
 * finish, and a killed process loses whatever was still buffered in the pipe, so a hang is exactly the case where their output is missing.
 *
 * This writes one line when a test begins and one when it ends. `stdbuf -oL` in the CI step is what makes each line leave the process immediately; without
 * it the same buffering would hold these lines too. A run that stops between a BEGIN and its END names the spec that hung.
 *
 * 079 (#289): the lines are also appended, one JSON object per test, to `test-results/e2e-results.jsonl` as the run goes - not written at the end, because the
 * end is what a killed run does not reach. The HTML report is written after the suite and its teardown; this file exists the moment the first test finishes, so
 * a run killed at the cap still leaves per-spec durations behind for the artifact step to collect. That is the measurement the local-profile question needs
 * (is the suite uniformly slower, or do one or two specs eat the budget), and it is the one thing a timed-out run has never produced.
 */
const RESULTS_FILE = path.join('test-results', 'e2e-results.jsonl');

const append = (record: Record<string, unknown>) => {
  try {
    fs.mkdirSync(path.dirname(RESULTS_FILE), { recursive: true });
    fs.appendFileSync(RESULTS_FILE, `${JSON.stringify(record)}\n`);
  } catch (error) {
    // The report is evidence, never a reason for the suite to fail: a read-only or missing directory loses the file, not the run.
    console.error(`[e2e] could not append ${RESULTS_FILE}: ${(error as Error).message}`);
  }
};

export default class ProgressReporter implements Reporter {
  onTestBegin(test: TestCase, result: TestResult): void {
    console.log(`[e2e] begin  ${test.titlePath().join(' › ')}  (attempt ${result.retry + 1})`);
    append({ event: 'begin', title: test.titlePath().join(' › '), project: test.parent.project()?.name ?? null, attempt: result.retry + 1 });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    console.log(`[e2e] end    ${test.titlePath().join(' › ')}  [${result.status}] ${Math.round(result.duration)}ms`);
    append({
      event: 'end',
      title: test.titlePath().join(' › '),
      project: test.parent.project()?.name ?? null,
      status: result.status,
      duration_ms: Math.round(result.duration),
      attempt: result.retry + 1,
      // The first error only: enough to tell a timeout from an assertion, without copying a whole stack into the artifact.
      error: result.errors[0]?.message?.split('\n')[0] ?? null,
    });
  }

  onEnd(result: FullResult): void {
    append({ event: 'run-end', status: result.status, duration_ms: Math.round(result.duration) });
  }
}
