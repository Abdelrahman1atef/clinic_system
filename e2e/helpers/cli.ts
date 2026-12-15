// 026 (US6, R24): runs a production CLI inside the running `api` container of the e2e stack — used for the
// steps §22 does not perform through the browser (the 24-hour reminder's communication tick).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { COMPOSE_ARGS, envE2ePath, repoRoot } from '../env';

export function runApiCli(script: string, args: string[]): string {
  return execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'api', 'node', `dist/cli/${script}.js`, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

/** 028: runs one SQL statement against the e2e database (the console has no UI for every state a spec needs) and returns its output. */
export function psql(sql: string): string {
  return execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'postgres', 'psql', '-U', 'clinic', '-d', 'clinic_e2e', '-tAc', sql], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

/** 028: clears the entitlement and limit caches after a SQL change to plans (a plan change through the console does this itself). */
export function flushCaches(): void {
  execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'redis', 'redis-cli', 'FLUSHALL'], { cwd: repoRoot, encoding: 'utf8' });
}

/**
 * 028: invalidates the entitlement resolution the way the product does - `entitlementService.bustAll` retires the
 * `entitlements:v` version stamp, and `resolve` treats an entry written under another stamp as a miss.
 *
 * `flushCaches()` alone is not enough after a SQL change to a plan or a specialty, and that is the whole reason this
 * exists. FLUSHALL deletes the version key, so every resolution written afterwards carries the stamp the next read
 * expects - and a request that resolved the OLD plan before the flush writes that resolution back after it, stamped
 * with the version the next read now expects. It is a hit for the rest of the 60 s TTL. That is why the same spec can
 * be green in one run and red in the next with nothing changed between them: whether a request was in flight across the
 * flush is timing, not code. Retiring the stamp leaves any such write-back stamped with a version `resolve` no longer
 * reads, so the next request recomputes from the database. Call it AFTER `flushCaches()`: the other order deletes the
 * stamp this just set.
 *
 * The stamp must not repeat, which is why it is the clock and not `bustAll`'s `INCR`. INCR is right in the product,
 * where the counter survives; here every call site flushes first, and FLUSHALL deletes the counter too, so INCR would
 * answer 1 every time - one protected cycle, then the same stamp for every cycle after it, which is a hit again for any
 * write-back captured under it. Time moves forward and the call sites are seconds apart, so the millisecond value
 * cannot repeat between them (a bump from another worker inside the same millisecond would reuse it; nothing here bumps
 * that fast). It stays an integer on purpose: `bustAll` is an INCR of this same key, and INCR on a non-integer fails
 * with an error the product only logs, which would lose the product's own invalidation for the rest of the run.
 *
 * The database comes from the stack's own env file rather than a literal 0. If `REDIS_DB` ever moves, this moves with
 * it - and it has to, because a stamp written into the wrong database fails in silence: `flushCaches()` is a FLUSHALL
 * and clears every database, so `resolve` would find no stamp and no entry, recompute from the database, read the new
 * plan and pass, while the race this helper exists for came back.
 */
export function bumpEntitlementVersion(): void {
  execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'redis', 'redis-cli', '-n', stackRedisDb(), 'SET', 'entitlements:v', String(Date.now())], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

/** The e2e API's Redis database, read from the env file global-setup.ts writes for the stack. */
function stackRedisDb(): string {
  try {
    const line = readFileSync(envE2ePath, 'utf8')
      .split('\n')
      .find((l) => l.startsWith('REDIS_DB='));
    return line?.slice('REDIS_DB='.length).trim() || '0';
  } catch {
    return '0';
  }
}

/** Runs one communication tick as if it were `at` (ISO datetime) — confirmations, reminders, follow-ups, overdue. */
export function communicationTick(at: Date): string {
  return runApiCli('communication-tick', ['--at', at.toISOString()]);
}
