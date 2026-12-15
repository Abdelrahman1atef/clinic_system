// 026 (US6, R24): runs a production CLI inside the running `api` container of the e2e stack — used for the
// steps §22 does not perform through the browser (the 24-hour reminder's communication tick).
import { execFileSync } from 'node:child_process';
import { COMPOSE_ARGS, repoRoot } from '../env';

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
 * 028: invalidates the entitlement resolution the way the product does - `entitlementService.bustAll` is a bump of the
 * `entitlements:v` version stamp, and `resolve` treats an entry written under another stamp as a miss.
 *
 * `flushCaches()` alone is not enough after a SQL change to a plan or a specialty, and that is the whole reason this
 * exists. FLUSHALL deletes the version key, so every resolution written afterwards carries the same stamp the next read
 * expects - and a request that resolved the OLD plan before the flush writes that resolution back after it, stamped
 * with the version the next read now expects. It is a hit for the rest of the 60 s TTL. That is why the same spec can
 * be green in one run and red in the next with nothing changed between them: whether a request was in flight across the
 * flush is timing, not code. A bump leaves any such write-back stamped with a version `resolve` no longer reads, so the
 * next request recomputes from the database. Call it AFTER `flushCaches()`: the other order deletes the stamp the bump
 * just made.
 *
 * Database 0 is the e2e API's (`REDIS_DB` in global-setup.ts). If that ever moves, this bump lands in another database and the
 * resolution stays stale - which fails the spec that called it, loudly, rather than passing on a plan nobody invalidated.
 */
export function bumpEntitlementVersion(): void {
  execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'redis', 'redis-cli', '-n', '0', 'INCR', 'entitlements:v'], { cwd: repoRoot, encoding: 'utf8' });
}

/** Runs one communication tick as if it were `at` (ISO datetime) — confirmations, reminders, follow-ups, overdue. */
export function communicationTick(at: Date): string {
  return runApiCli('communication-tick', ['--at', at.toISOString()]);
}
