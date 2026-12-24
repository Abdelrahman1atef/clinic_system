/**
 * T036-02 (079 WP-05): how fresh the local installation's last backup is, read from the file `backup.sh` writes.
 *
 * This is a **detail**, not a dependency. Readiness answers one question - can the application serve - and the answer here never changes it: a
 * backup that is behind is a fact to show somebody, not a reason to stop a dentist seeing patients. Two different words, because two different
 * people read them at two different times:
 *
 *   unready        the application cannot serve (database, Redis, storage);
 *   a stale backup the application serves, and someone should be told.
 *
 * No path is `not-configured`, not `stale`: a hosted installation has no file (it pings a URL instead), and reporting "stale" there would
 * be a false alarm on every hosted clinic. A path whose file has not been written yet is `never-run`, not `unreadable` (#547): that is every local
 * installation until its first backup, and `unreadable` is the word that says something is broken.
 */
import fs from 'fs';
import { dirname } from 'path';

/**
 * How often a backup is expected, in one place. `backup.sh` runs hourly and keeps 48 hours of hourly copies; stale is twice that, because one
 * missed run is a hiccup and two in a row is a pattern. The clinic's screen and this file both read these numbers rather than each holding their
 * own copy - they were two constants joined by a comment, and changing the interval would have moved one side only.
 */
export const EXPECTED_INTERVAL_HOURS = 1;
export const STALE_AFTER_HOURS = EXPECTED_INTERVAL_HOURS * 2;
export const STALE_AFTER_SECONDS = STALE_AFTER_HOURS * 3600;

/** How far ahead of now a run's timestamp may be before the clock, not the backup, is what is wrong. */
export const CLOCK_SKEW_TOLERANCE_SECONDS = 60;

export type BackupFreshnessState = 'not-configured' | 'never-run' | 'unreadable' | 'fresh' | 'stale';

export interface BackupFreshness {
  state: BackupFreshnessState;
  /** When the run finished, when the file says so. */
  at: string | null;
  age_seconds: number | null;
  /** What that run did, when the file says so - a fresh file about a failed run is not a good backup. */
  outcome: 'success' | 'failed' | null;
  /**
   * Why the run failed, when it did; and why the record is `unreadable`, always: `directory-missing`, `open-failed:<code>`, `not-json`,
   * `no-finished-at` or `clock-skew`.
   */
  reason: string | null;
  /** The file is dated more than `CLOCK_SKEW_TOLERANCE_SECONDS` ahead of now, so its age cannot be trusted. */
  clock_skew: boolean;
}

/**
 * A public probe answered from a short cache, like the readiness checks beside it: the file is read on every poll otherwise, and the answer only
 * changes when a backup runs. Off under test, where a test writes the file and asks again.
 */
let cacheMs = process.env.NODE_ENV === 'test' ? 0 : 3000;
// Keyed by path as well as time: a cache that ignored its argument would answer a call about one file with another file's answer.
let cached: { at: number; path: string | undefined; value: BackupFreshness } | null = null;
export const setBackupFreshnessCacheMs = (ms: number): void => {
  cacheMs = ms;
  cached = null;
};

const NO_RECORD = { at: null, age_seconds: null, outcome: null, reason: null, clock_skew: false } as const;
const unreadable = (reason: string): BackupFreshness => ({ ...NO_RECORD, state: 'unreadable', reason });

const read = (now: Date, path: string | undefined): BackupFreshness => {
  if (!path || !path.trim()) return { ...NO_RECORD, state: 'not-configured' };
  let raw: string;
  try {
    raw = fs.readFileSync(path, 'utf8');
  } catch (error) {
    // The path is configured and the file cannot be read: that is a fact worth reporting, and it is not the same as no file being configured. Not there
    // is not the same as not readable either - but only where the directory is: a path that leads nowhere is a wrong setting, not a first backup to wait for.
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
    if (code !== 'ENOENT') return unreadable(`open-failed:${code}`);
    return fs.existsSync(dirname(path)) ? { ...NO_RECORD, state: 'never-run' } : unreadable('directory-missing');
  }
  let parsed: { finished_at?: unknown; outcome?: unknown; reason?: unknown } | null;
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return unreadable('not-json');
  }
  const finishedAt = typeof parsed?.finished_at === 'string' ? new Date(parsed.finished_at) : null;
  if (!parsed || !finishedAt || Number.isNaN(finishedAt.getTime())) return unreadable('no-finished-at');
  // A timestamp in the future is a wrong clock, not a perfectly fresh backup. The age is not clamped to zero and reported as fresh: that is the
  // answer this refuses one file over for the RPO, and `/health/ready` is what a hosting monitor polls. The file cannot be trusted, so its state is
  // `unreadable` and `clock_skew` says which kind of unreadable it is.
  if ((finishedAt.getTime() - now.getTime()) / 1000 > CLOCK_SKEW_TOLERANCE_SECONDS) {
    return { ...unreadable('clock-skew'), at: finishedAt.toISOString(), clock_skew: true };
  }
  const ageSeconds = Math.max(0, Math.round((now.getTime() - finishedAt.getTime()) / 1000));
  const outcome = parsed.outcome === 'success' || parsed.outcome === 'failed' ? parsed.outcome : null;
  return {
    state: ageSeconds > STALE_AFTER_SECONDS ? 'stale' : 'fresh',
    at: finishedAt.toISOString(),
    age_seconds: ageSeconds,
    outcome,
    reason: typeof parsed.reason === 'string' && parsed.reason ? parsed.reason : null,
    clock_skew: false,
  };
};

export const backupFreshness = (now = new Date(), path = process.env.BACKUP_HEARTBEAT_FILE): BackupFreshness => {
  const at = now.getTime();
  if (cacheMs > 0 && cached && cached.path === path && at - cached.at < cacheMs) return cached.value;
  const value = read(now, path);
  if (cacheMs > 0) cached = { at, path, value };
  return value;
};
