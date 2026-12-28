/**
 * 079 (#1034): stopping the clinic's own processes for the length of a restore.
 *
 * The restore renames the live database aside and the restored copy into its place. The API's connection pool does not know that happened: it
 * holds connections opened against the old database and, once the rename lands, every one of them answers "Database clinic_system does not
 * exist" while a brand new connection works. That is what put a clinic in front of a 503 `recovery_state_unreadable` on a restore that had
 * actually succeeded, and it is intermittent for the reason that makes it worst: it depends on whether the pool happened to reconnect inside
 * the window between the freeze and the rename.
 *
 * The fix is to remove the window rather than narrow it: a pool that does not exist cannot reconnect. So the clinic's services are stopped
 * before the restore touches anything and started again when it is over - and `sc.exe stop` is a request, not a fact, so the stop is waited on
 * and verified before the restore is allowed to proceed.
 *
 * Every `sc.exe` answer here is read for what it says rather than for whether it exited zero. Three answers that used to be one are now three:
 * a service that is not installed (1060) holds no pool, a query that could not be answered says nothing about the pool and therefore refuses,
 * and a start that did not take is named in the record instead of being counted as a start that happened.
 *
 * The database service is deliberately not in this list. The restore is a database server operation, and stopping `kelancare-postgres` would
 * stop the thing doing the work.
 */

import type { ChildResult, SpawnFn } from './exec';
import type { Writers } from './restore';

/** Gateway first so nothing new is accepted while the API is going down; the start order is the reverse. */
export const WRITER_SERVICES = ['clinic-gateway', 'clinic-api', 'clinic-worker'] as const;

/** `sc.exe query` reports `STATE : 4  RUNNING`. Anything else is not a state this trusts. */
export const stateOf = (stdout: string): string | null => {
  const match = /STATE\s*:\s*\d+\s+([A-Z_]+)/.exec(stdout);
  return match?.[1] ?? null;
};

/**
 * What `sc query` said about one service. "Not installed" and "could not be asked" are different facts and are kept apart: the first holds no
 * pool, and the second is the one answer that must never be read as "it is not running".
 */
type ServiceAnswer = { kind: 'state'; state: string } | { kind: 'missing' } | { kind: 'unknown'; detail: string };

export interface WritersOptions {
  spawn: SpawnFn;
  env: NodeJS.ProcessEnv;
  services?: readonly string[];
  /** How long a service is given to reach STOPPED. `sc.exe` returns as soon as the request is accepted. */
  stopTimeoutMs?: number;
  /** How long a service is given to reach RUNNING again. */
  startTimeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Whether `sc.exe` answered with a particular Win32 code. It reports the code as its exit status and its message without the number - so the exit
 * status is what is compared, and the text is only a fallback for a wrapper that passes the code through instead of exiting with it.
 */
const answeredWith = (result: ChildResult, code: number): boolean => result.code === code || new RegExp(`\\b${code}\\b`).test(result.stdout + result.stderr);

/** What `sc.exe` said, in one line, for a sentence that has to name the reason. */
const why = (result: ChildResult): string =>
  result.timedOut ? 'sc.exe did not answer before its deadline' : (result.stderr || result.stdout).trim() || `sc.exe exited ${result.code}`;

export const windowsWriters = (options: WritersOptions): Writers => {
  const services = options.services ?? WRITER_SERVICES;
  const stopTimeoutMs = options.stopTimeoutMs ?? 60_000;
  const startTimeoutMs = options.startTimeoutMs ?? 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;

  /** One `sc.exe` call. A spawn that rejects is answered rather than thrown: every caller here has a sentence to put it in. */
  const run = async (args: string[], timeoutMs: number): Promise<ChildResult | { error: string }> => {
    try {
      return await options.spawn({ file: 'sc.exe', args, env: options.env, timeoutMs });
    } catch (error) {
      return { error: messageOf(error) };
    }
  };

  const query = async (name: string): Promise<ServiceAnswer> => {
    const result = await run(['query', name], 15_000);
    if ('error' in result) return { kind: 'unknown', detail: `sc.exe could not be run: ${result.error}` };
    if (result.code === 0) {
      const state = stateOf(result.stdout);
      return state === null ? { kind: 'unknown', detail: 'sc query answered nothing this could read' } : { kind: 'state', state };
    }
    // 1060 is "the specified service does not exist as an installed service": there is no process here to hold a connection pool.
    if (answeredWith(result, 1060)) return { kind: 'missing' };
    return { kind: 'unknown', detail: why(result) };
  };

  /**
   * Wait for a state, polling until the deadline. The last state seen is carried out so the refusal can name it.
   *
   * `missingIsOk` is the whole difference between the two waits: a service that has gone away holds no pool, so it is stopped as far as a
   * restore is concerned - and the same disappearance while waiting for RUNNING is a service that is not there, which is not a start.
   */
  const waitFor = async (name: string, wanted: string, deadline: number, seen: string | null, missingIsOk: boolean): Promise<{ ok: true } | { ok: false; detail: string; state: string | null }> => {
    let last = seen;
    while (now() < deadline) {
      const answer = await query(name);
      if (answer.kind === 'state' && answer.state === wanted) return { ok: true };
      if (answer.kind === 'missing') {
        if (missingIsOk) return { ok: true };
        return { ok: false, detail: `${name} is not installed, so it is not running`, state: last };
      }
      // A service that cannot be queried at all is reported rather than waited on for a minute.
      if (answer.kind === 'unknown') return { ok: false, detail: `${name} could not be queried while waiting for ${wanted}: ${answer.detail}`, state: last };
      last = answer.state;
      await sleep(pollIntervalMs);
    }
    return { ok: false, detail: '', state: last };
  };

  const stopOne = async (name: string): Promise<{ ok: true } | { ok: false; detail: string }> => {
    const before = await query(name);
    // A service that is not installed holds no pool, and one that is already stopped needs no request.
    if (before.kind === 'missing') return { ok: true };
    // A query that could not be answered is a refusal, not a pass: the restore renames a database under a pool, and "I could not ask" is the one
    // answer that must not be read as "it is not running".
    if (before.kind === 'unknown') return { ok: false, detail: `${name} could not be queried, so it is not known whether it is stopped: ${before.detail}` };
    if (before.state === 'STOPPED') return { ok: true };
    const requested = await run(['stop', name], 30_000);
    if ('error' in requested) return { ok: false, detail: `${name} could not be asked to stop: ${requested.error}` };
    // 1062 is "the service has not been started": the state this wanted, reached before it asked.
    if (requested.code !== 0 && !answeredWith(requested, 1062)) {
      return { ok: false, detail: `${name} could not be asked to stop: ${why(requested)}` };
    }
    const waited = await waitFor(name, 'STOPPED', now() + stopTimeoutMs, before.state, true);
    if (waited.ok) return { ok: true };
    if (waited.detail !== '') return { ok: false, detail: waited.detail };
    return { ok: false, detail: `${name} did not reach STOPPED within ${Math.round(stopTimeoutMs / 1000)}s (it is ${waited.state ?? 'unknown'})` };
  };

  const startOne = async (name: string): Promise<{ ok: true } | { ok: false; detail: string }> => {
    const before = await query(name);
    if (before.kind === 'state' && before.state === 'RUNNING') return { ok: true };
    if (before.kind === 'missing') return { ok: false, detail: `${name} is not installed, so it was not started` };
    const requested = await run(['start', name], 30_000);
    if ('error' in requested) return { ok: false, detail: `${name} could not be asked to start: ${requested.error}` };
    // 1056 is "an instance of the service is already running": the state this wanted, reached before it asked.
    if (requested.code !== 0 && !answeredWith(requested, 1056)) {
      return { ok: false, detail: `${name} did not start: ${why(requested)}` };
    }
    // `sc start` answers when the request is accepted, not when the service is up - so the state is what is believed, not the exit code.
    const waited = await waitFor(name, 'RUNNING', now() + startTimeoutMs, before.kind === 'state' ? before.state : null, false);
    if (waited.ok) return { ok: true };
    if (waited.detail !== '') return { ok: false, detail: waited.detail };
    return { ok: false, detail: `${name} did not reach RUNNING within ${Math.round(startTimeoutMs / 1000)}s (it is ${waited.state ?? 'unknown'})` };
  };

  return {
    stop: async () => {
      for (const name of services) {
        const result = await stopOne(name);
        // The first failure stops the loop: a clinic with its gateway down and its API up is a state nobody asked for, and the restore refuses
        // from here with the clinic whole.
        if (!result.ok) return result;
      }
      return { ok: true };
    },
    start: async () => {
      // Every service is attempted even after one fails: one that will not come up must not keep the others down, and each failure is named.
      const failures: string[] = [];
      for (const name of [...services].reverse()) {
        const result = await startOne(name);
        if (!result.ok) failures.push(result.detail);
      }
      return failures.length === 0 ? { ok: true } : { ok: false, detail: failures.join('; ') };
    },
  };
};
