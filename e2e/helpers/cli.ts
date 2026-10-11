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

/** Runs one communication tick as if it were `at` (ISO datetime) — confirmations, reminders, follow-ups, overdue. */
export function communicationTick(at: Date): string {
  return runApiCli('communication-tick', ['--at', at.toISOString()]);
}
