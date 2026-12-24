// T071-02 (079 WP-05): the clinic's view of its own backups. Three facts, and each one is a question a clinic owner actually asks:
// when did a backup last succeed, how long ago was that, and if the last attempt failed, why.
import * as local from './local-recovery';
import * as repository from './backup.repository';

/**
 * How often a backup is expected: `deploy/backup/backup.sh` runs hourly and keeps 48 hours of hourly copies, so a day-old success is already
 * outside what the target is meant to hold. Stale is twice that, because one missed run is a hiccup and two in a row is a pattern - and a screen
 * that cried wolf after a single late run is a screen nobody reads.
 */
// One source for the interval and the stale window: `shared/backup-heartbeat.ts` reads the same file for `/health/ready`, and two constants joined
// by a comment would drift the day the interval changes.
export { EXPECTED_INTERVAL_HOURS, STALE_AFTER_HOURS, CLOCK_SKEW_TOLERANCE_SECONDS } from '../../shared/backup-heartbeat';
import { CLOCK_SKEW_TOLERANCE_SECONDS, EXPECTED_INTERVAL_HOURS, STALE_AFTER_HOURS } from '../../shared/backup-heartbeat';

/**
 * T036-02 (079 WP-05): the recovery point objective the product is built to - the most data a restore may lose. The backup runs hourly, so an
 * hour is the target; it is a documented number rather than a sentence so a report can quote it and a test can hold it.
 */
export const RPO_TARGET_SECONDS = EXPECTED_INTERVAL_HOURS * 3600;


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
  /**
   * T036-02: the recovery point, as a number. `rpo_seconds` is how much data a restore right now would lose - the age of the newest successful
   * run. `null` when there is no success to measure from, or when the newest one is dated in the future, because a clock that is wrong must not
   * read as a perfect recovery point.
   */
  rpo_seconds: number | null;
  rpo_target_seconds: number;
  rpo_within_target: boolean | null;
  /** True when the newest success is dated more than `CLOCK_SKEW_TOLERANCE_SECONDS` ahead of now. */
  clock_skew: boolean;
}

const secondsBetween = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));

/**
 * Health is decided from the two rows, in this order: a failure newer than the last success is `failing` (the backup is not working now), a
 * success older than the stale window is `late`, a recent success is `ok`. A success followed by a later failure is still `failing` even though
 * there is a good backup on disk, because the clinic's next backup is the one that will not exist.
 */
/**
 * T092: the run rows, plus what the local recovery service published about itself.
 *
 * The two are separate on purpose and neither is derived from the other. The rows are written by the backup itself and need the database; the service's
 * document is written by the service and needs only a disk. A screen shows both and surfaces a disagreement rather than reconciling it - and when there is
 * no local service (a hosted installation), `local.state` says so instead of leaving an empty card that reads like a clinic with no backups.
 */
export const statusWithLocalService = async (now = new Date()): Promise<BackupStatus & { local: local.LocalServiceView }> => ({
  ...(await status(now)),
  local: local.readLocalService(),
});

/** Ask the recovery service to move the destination. It validates the path and it is the only writer of the settings document. */
export const changeDestination = (target: string, requestedBy: string | null): { request_id: string } => local.requestDestination(target, requestedBy);

/** Ask the recovery service for a backup now. */
export const runNow = (requestedBy: string | null): { request_id: string } => local.requestBackupNow(requestedBy);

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

  // T036-02: the recovery point. A run dated in the future is a wrong clock, not a perfect backup, so it yields no RPO at all rather than zero.
  const skew = success ? (success.finished_at.getTime() - now.getTime()) / 1000 > CLOCK_SKEW_TOLERANCE_SECONDS : false;
  const rpoSeconds = successView && !skew ? successView.age_seconds : null;

  return {
    health,
    last_success: successView,
    last_failure: failureView,
    runs_recorded: runs,
    expected_interval_hours: EXPECTED_INTERVAL_HOURS,
    stale_after_hours: STALE_AFTER_HOURS,
    rpo_seconds: rpoSeconds,
    rpo_target_seconds: RPO_TARGET_SECONDS,
    rpo_within_target: rpoSeconds === null ? null : rpoSeconds <= RPO_TARGET_SECONDS,
    clock_skew: skew,
  };
};
