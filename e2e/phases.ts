/**
 * 079 (#278): a phase that hangs names itself.
 *
 * On 2026-12-18 the e2e job was killed at its 33-minute cap having printed nothing between `bootstrap complete` and the
 * kill: no spec name, no phase, nothing to attribute 32 minutes to. Playwright's own reporters print as tests finish, and a
 * killed process loses what is still buffered, so the case where output matters most is the case where there is none.
 *
 * Two things make the next one diagnosable, and both are here rather than in the specs:
 *
 *   1. **A name before the work.** Every step of the setup announces itself before it starts, so the log's last line is the
 *      phase the run is in, whatever killed it.
 *   2. **A budget per phase.** A phase that exceeds its own budget fails with its name in the message instead of spending the
 *      job's whole allowance. The budgets are per kind of work - a docker build is minutes, a `compose exec` is seconds - and
 *      each is overridable (`E2E_PHASE_<NAME>_SECONDS`) for a slow machine.
 *
 * The `docker` calls are bounded by `execFileSync`'s own `timeout`, which kills the child; a JavaScript timer cannot interrupt
 * a synchronous call, so a `Promise.race` around `execFileSync` would leave the child running and the phase un-ended.
 */

/** The phase in progress, for the signal handler and for anything that has to say where the run was when it stopped. */
let current: string | null = null;
export const currentPhase = (): string | null => current;

const budgets: Record<string, number> = {
  'reset the stack': 180,
  // #672: an image's install is two attempts of 300s plus the 15s kill grace each, so the api image - whose build and runtime
  // stages both install - can legitimately spend 1260s inside the guard before it fails. 900 was the single-attempt bound, and a
  // phase shorter than the guard it contains kills the build the guard was about to let through, which is #672 one level up.
  'build the images': 1500,
  'start the stack': 420,
  'create the storage bucket': 120,
  'wait for /health/ready': 240,
  'bootstrap the first organisation': 180,
  'restart the api after bootstrap': 180,
  'reuse the running stack': 240,
};

/** The budget in milliseconds for a phase, overridable per phase from the environment. */
export const budgetMs = (name: string): number => {
  const key = `E2E_PHASE_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_SECONDS`;
  const seconds = Number(process.env[key] ?? budgets[name] ?? 300);
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 300) * 1_000;
};

/**
 * Announce a phase, run it, and fail with its name if it takes longer than its budget. Synchronous work is bounded by
 * `budgetMs(name)` passed to the call that runs it (see `compose`), not by the timer here.
 */
export async function phase<T>(name: string, run: () => Promise<T> | T): Promise<T> {
  const limit = budgetMs(name);
  current = name;
  console.log(`[e2e] phase  ${name}  start (budget ${Math.round(limit / 1000)}s)`);
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`phase "${name}" timed out after ${Math.round(limit / 1000)}s`)), limit);
  });
  try {
    const value = await Promise.race([Promise.resolve().then(run), expired]);
    console.log(`[e2e] phase  ${name}  done ${Date.now() - started}ms`);
    return value;
  } catch (error) {
    console.error(`[e2e] phase  ${name}  FAILED after ${Date.now() - started}ms: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    current = null;
  }
}

/**
 * What a signal says: which phase it interrupted. Installed by the global setup, because Playwright's `globalTimeout` ends the
 * run by stopping the worker and a stopped worker that says where it was is the whole difference between a run and an
 * investigation.
 */
export const installPhaseSignalHandlers = (): void => {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      console.error(`[e2e] received ${signal} during phase: ${current ?? '(between phases)'}`);
    });
  }
};
