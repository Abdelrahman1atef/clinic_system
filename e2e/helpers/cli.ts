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

/** Runs one communication tick as if it were `at` (ISO datetime) — confirmations, reminders, follow-ups, overdue. */
export function communicationTick(at: Date): string {
  return runApiCli('communication-tick', ['--at', at.toISOString()]);
}
