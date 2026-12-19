/**
 * 079 (WP-06): when `clinic-recovery` runs.
 *
 * The Docker installation schedules the backup with `deploy/backup/crontab`: hourly on the UTC hour, and the 02:00 run is the one that also takes the
 * daily copy. That file cannot drive a Windows service, so its two rules are restated here as arithmetic - and this is the only place they are
 * restated, which is why the numbers below name the file they came from.
 *
 * Computed from the clock rather than from the last run: a slot is a time of day, not "an hour after the last one finished", and a run that takes
 * forty minutes would otherwise push every later slot by forty minutes.
 */

export const HOURLY_INTERVAL_MINUTES = 60;
export const HOURLY_INTERVAL_MS = HOURLY_INTERVAL_MINUTES * 60 * 1000;

/** `deploy/backup/crontab`: `0 2 * * *` takes `--daily`; the other twenty-three hours do not. UTC, like the timestamps the target holds. */
export const DAILY_UTC_HOUR = 2;

export interface Slot {
  /** The next UTC hour boundary strictly after the moment given. */
  due: Date;
  /** True when that slot is the daily one. */
  daily: boolean;
}

export const nextDue = (from: Date): Slot => {
  const due = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), from.getUTCHours() + 1, 0, 0, 0));
  return { due, daily: due.getUTCHours() === DAILY_UTC_HOUR };
};

/**
 * Whether a recorded slot has arrived. `null` means nothing has been scheduled yet - a service that has just been installed runs rather than waiting
 * for a slot that does not exist. A slot that cannot be parsed is refused rather than read as "not due", because "not due" is how a backup stops
 * happening for a month without anybody noticing.
 */
export const isDue = (slot: string | null, now: Date): boolean => {
  if (slot === null || slot === '') return true;
  const at = new Date(slot);
  if (Number.isNaN(at.getTime())) throw new Error(`the recorded slot is not a date: ${slot}`);
  return at.getTime() <= now.getTime();
};

/**
 * Whether the run for a slot takes `--daily`. A slot that was missed and is being made up uses the slot's own answer, so a machine that was off at
 * 02:00 still takes the daily copy when it wakes - `backup.sh` would take it anyway when the day has no copy yet, and this keeps the two agreeing
 * instead of relying on that.
 */
export const dailyAt = (slot: string | null, now: Date): boolean => {
  if (slot === null || slot === '') return now.getUTCHours() === DAILY_UTC_HOUR;
  const at = new Date(slot);
  if (Number.isNaN(at.getTime())) return now.getUTCHours() === DAILY_UTC_HOUR;
  return at.getUTCHours() === DAILY_UTC_HOUR;
};
