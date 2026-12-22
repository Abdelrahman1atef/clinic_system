/**
 * Polls until a condition holds, and fails saying what it was waiting for.
 *
 * A fixed `setTimeout` before an assertion is a guess about how long a queue, a worker or an HTTP handler takes on the machine the test happens to be running
 * on. It passes on an idle laptop and fails on a loaded runner - and the failure points at the assertion, not at the wait, so the next person reads a diff that
 * cannot reach the file and concludes the test is flaky. `tests/support-sessions/read-only.test.ts` went red that way on a pull request that touched nothing
 * near it.
 *
 * This is the same shape as `waitForAudit`: ask again until the answer is there, and fail with a bound so a notification that is genuinely never written
 * still fails the test instead of passing on a slow machine.
 */
export const waitFor = async <T>(
  condition: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  options: { what: string; timeoutMs?: number; intervalMs?: number },
): Promise<T> => {
  const timeoutMs = options.timeoutMs ?? 4000;
  const intervalMs = options.intervalMs ?? 50;
  const started = Date.now();
  for (;;) {
    const value = await condition();
    if (value) return value as T;
    if (Date.now() - started > timeoutMs) throw new Error(`Waited ${Date.now() - started}ms for ${options.what}, and it never happened`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
};
