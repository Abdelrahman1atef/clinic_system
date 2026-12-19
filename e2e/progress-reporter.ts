import type { Reporter, TestCase, TestResult } from '@playwright/test';

/**
 * #288: the spec that is running, printed when it starts rather than when it ends.
 *
 * Three `e2e` failures in one night arrived without evidence, and the third was the worst: the step was killed at its 33-minute timeout and the log carried
 * nothing at all between `bootstrap complete` and the kill - not a spec name, not a failure, not the run header. Playwright's own reporters print as tests
 * finish, and a killed process loses whatever was still buffered in the pipe, so a hang is exactly the case where their output is missing.
 *
 * This writes one line when a test begins and one when it ends. `stdbuf -oL` in the CI step is what makes each line leave the process immediately; without
 * it the same buffering would hold these lines too. A run that stops between a BEGIN and its END names the spec that hung.
 */
export default class ProgressReporter implements Reporter {
  onTestBegin(test: TestCase, result: TestResult): void {
    console.log(`[e2e] begin  ${test.titlePath().join(' › ')}  (attempt ${result.retry + 1})`);
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    console.log(`[e2e] end    ${test.titlePath().join(' › ')}  [${result.status}] ${Math.round(result.duration)}ms`);
  }
}
