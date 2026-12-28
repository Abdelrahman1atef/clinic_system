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
 * The database service is deliberately not in this list. The restore is a database server operation, and stopping `kelancare-postgres` would
 * stop the thing doing the work.
 */

import type { SpawnFn } from './exec';
import type { Writers } from './restore';

/** Gateway first so nothing new is accepted while the API is going down; the start order is the reverse. */
export const WRITER_SERVICES = ['clinic-gateway', 'clinic-api', 'clinic-worker'] as const;

/** `sc.exe query` reports `STATE : 4  RUNNING`. Anything else - a missing service, a query that failed - is not a state this trusts. */
export const stateOf = (stdout: string): string | null => {
  const match = /STATE\s*:\s*\d+\s+([A-Z_]+)/.exec(stdout);
  return match?.[1] ?? null;
};

export interface WritersOptions {
  spawn: SpawnFn;
  env: NodeJS.ProcessEnv;
  services?: readonly string[];
  /** How long a service is given to reach STOPPED. `sc.exe` returns as soon as the request is accepted. */
  stopTimeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const windowsWriters = (options: WritersOptions): Writers => {
  const services = options.services ?? WRITER_SERVICES;
  const stopTimeoutMs = options.stopTimeoutMs ?? 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;

  const run = async (args: string[], timeoutMs: number) =>
    options.spawn({ file: 'sc.exe', args, env: options.env, timeoutMs });

  const query = async (name: string): Promise<string | null> => {
    const result = await run(['query', name], 15_000);
    if (result.code !== 0) return null;
    return stateOf(result.stdout);
  };

  const stopOne = async (name: string): Promise<{ ok: true } | { ok: false; detail: string }> => {
    const before = await query(name);
    // A service that is already stopped needs no request, and `sc stop` on one answers 1062, which is not a failure.
    if (before === 'STOPPED' || before === null) return { ok: true };
    const requested = await run(['stop', name], 30_000);
    // 1062 is "the service has not been started": the state this wanted, reached before it asked.
    if (requested.code !== 0 && !/1062/.test(requested.stdout + requested.stderr)) {
      return { ok: false, detail: `${name} could not be asked to stop: ${(requested.stderr || requested.stdout).trim() || `sc.exe exited ${requested.code}`}` };
    }
    const deadline = now() + stopTimeoutMs;
    let last: string | null = before;
    while (now() < deadline) {
      last = await query(name);
      if (last === 'STOPPED') return { ok: true };
      // A service that has gone away is stopped as far as a pool is concerned, and one that cannot be queried at all is reported rather than
      // waited on for a minute.
      if (last === null) return { ok: false, detail: `${name} could not be queried while stopping` };
      await sleep(pollIntervalMs);
    }
    return { ok: false, detail: `${name} did not reach STOPPED within ${Math.round(stopTimeoutMs / 1000)}s (it is ${last ?? 'unknown'})` };
  };

  const startOne = async (name: string): Promise<void> => {
    const state = await query(name);
    if (state === 'RUNNING') return;
    await run(['start', name], 30_000);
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
      for (const name of [...services].reverse()) await startOne(name);
    },
  };
};
