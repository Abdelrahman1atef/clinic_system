/**
 * 079 (WP-06): the heartbeat `/health/ready` reads, written by the service that schedules the backups.
 *
 * In the Docker installation `backup.sh` writes this file from its own EXIT trap, and that is right there: the container's whole job is the backup, so
 * "the file is fresh" and "the scheduler is alive" are the same statement.
 *
 * Natively they are two statements. The service is the scheduler, and a scheduler that died last week leaves the file from its last good run looking
 * recent - `/health/ready` then reports backups that are fine on a machine where nothing is scheduled at all, which is the failure a clinic will
 * never notice by itself. So the service writes the heartbeat after every attempt, and the file's age is the service's age. A stale heartbeat now
 * means the thing that runs backups is not running.
 *
 * `backup.sh` still writes the same file during its run; the service overwrites it a moment later with the same facts. One writer per installation
 * once the run is over, and the shape is `shared/backup-heartbeat.ts`'s, which is the reader that has to accept it.
 */

import fs from 'fs';
import path from 'path';

import type { RecoveryState } from './state';

export interface Heartbeat {
  outcome: 'success' | 'failed';
  finished_at: string;
  reason: string;
  /** What the failed run said about it. In the file only: `/health/ready` is public and does not repeat it (#953). */
  detail: string;
  documents: number;
}

/**
 * The heartbeat a state implies, or `null` when no attempt has happened. `null` is the honest answer for a machine whose first run has not finished:
 * writing a file that says "success" before anything ran is the one lie this file could tell, and a file that says "failed" would page somebody about
 * a backup that is still going.
 */
export const heartbeatFrom = (state: RecoveryState): Heartbeat | null => {
  const attempt = state.last_attempt;
  if (!attempt) return null;
  const outcome = attempt.outcome === 'success' ? 'success' : 'failed';
  return {
    outcome,
    finished_at: attempt.finished_at,
    // A success carries no reason. A failure always carries one: `unknown` is still better than an empty string, which reads as "no problem".
    reason: outcome === 'success' ? '' : (attempt.reason ?? 'unknown'),
    detail: outcome === 'success' ? '' : (attempt.detail ?? ''),
    documents: attempt.documents,
  };
};

export const writeHeartbeat = (file: string, state: RecoveryState): boolean => {
  const heartbeat = heartbeatFrom(state);
  if (!heartbeat) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(heartbeat)}\n`, 'utf8');
  return true;
};
