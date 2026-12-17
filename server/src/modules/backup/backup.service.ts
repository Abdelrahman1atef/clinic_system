// T071-02 (079 WP-05): the clinic's view of its own backups. Three facts, and each one is a question a clinic owner actually asks:
// when did a backup last succeed, how long ago was that, and if the last attempt failed, why.
import * as repository from './backup.repository';

/**
 * How often a backup is expected: `deploy/backup/backup.sh` runs hourly and keeps 48 hours of hourly copies, so a day-old success is already
 * outside what the target is meant to hold. Stale is twice that, because one missed run is a hiccup and two in a row is a pattern - and a screen
 * that cried wolf after a single late run is a screen nobody reads.
 */
export const EXPECTED_INTERVAL_HOURS = 1;
export const STALE_AFTER_HOURS = EXPECTED_INTERVAL_HOURS * 2;

export type BackupHealth = 'ok' | 'late' | 'failing' | 'unknown';

export interface BackupStatus {
  /** `unknown` when no run has ever been recorded - not the same thing as a run that succeeded, and it must not read like one. */
  health: BackupHealth;
  last_success: { finished_at: string; age_seconds: number; target_kind: string } | null;
  last_failure: { finished_at: string; age_seconds: number; reason: string; detail: string | null } | null;
  /** Runs on record. Zero means the screen says "no backup has ever been recorded" instead of showing an empty, healthy-looking screen. */
  runs_recorded: number;
  expected_interval_hours: number;
  stale_after_hours: number;
}

const secondsBetween = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));

/**
 * Health is decided from the two rows, in this order: a failure newer than the last success is `failing` (the backup is not working now), a
 * success older than the stale window is `late`, a recent success is `ok`. A success followed by a later failure is still `failing` even though
 * there is a good backup on disk, because the clinic's next backup is the one that will not exist.
 */
export const status = async (now = new Date()): Promise<BackupStatus> => {
  const [success, failure, runs] = await Promise.all([repository.latest('success'), repository.latest('failed'), repository.count()]);
  const successView = success
    ? { finished_at: success.finished_at.toISOString(), age_seconds: secondsBetween(success.finished_at, now), target_kind: success.target_kind }
    : null;
  const failureView = failure
    ? {
        finished_at: failure.finished_at.toISOString(),
        age_seconds: secondsBetween(failure.finished_at, now),
        reason: failure.reason ?? 'unrecorded',
        detail: failure.detail,
      }
    : null;

  const health: BackupHealth = (() => {
    if (!successView) return runs === 0 ? 'unknown' : 'failing';
    if (failureView && failureView.finished_at > successView.finished_at) return 'failing';
    return successView.age_seconds > STALE_AFTER_HOURS * 3600 ? 'late' : 'ok';
  })();

  return {
    health,
    last_success: successView,
    last_failure: failureView,
    runs_recorded: runs,
    expected_interval_hours: EXPECTED_INTERVAL_HOURS,
    stale_after_hours: STALE_AFTER_HOURS,
  };
};
