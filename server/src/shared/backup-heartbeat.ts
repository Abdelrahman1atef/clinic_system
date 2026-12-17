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
 * A missing file is `not-configured`, not `stale`: a hosted installation has no file (it pings a URL instead), and reporting "stale" there would
 * be a false alarm on every hosted clinic.
 */
import fs from 'fs';

export type BackupFreshnessState = 'not-configured' | 'unreadable' | 'fresh' | 'stale';

export interface BackupFreshness {
  state: BackupFreshnessState;
  /** When the run finished, when the file says so. */
  at: string | null;
  age_seconds: number | null;
  /** What that run did, when the file says so - a fresh file about a failed run is not a good backup. */
  outcome: 'success' | 'failed' | null;
  /** Why the run failed, when it did. */
  reason: string | null;
}

/** Twice the hourly interval, the same threshold the clinic's screen uses (`backup.service.ts`). */
export const STALE_AFTER_SECONDS = 2 * 3600;

export const backupFreshness = (now = new Date(), path = process.env.BACKUP_HEARTBEAT_FILE): BackupFreshness => {
  if (!path || !path.trim()) return { state: 'not-configured', at: null, age_seconds: null, outcome: null, reason: null };
  let raw: string;
  try {
    raw = fs.readFileSync(path, 'utf8');
  } catch {
    // The path is configured and the file cannot be read: that is a fact worth reporting, and it is not the same as no file being configured.
    return { state: 'unreadable', at: null, age_seconds: null, outcome: null, reason: null };
  }
  let parsed: { finished_at?: unknown; outcome?: unknown; reason?: unknown };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return { state: 'unreadable', at: null, age_seconds: null, outcome: null, reason: null };
  }
  const finishedAt = typeof parsed.finished_at === 'string' ? new Date(parsed.finished_at) : null;
  if (!finishedAt || Number.isNaN(finishedAt.getTime())) {
    return { state: 'unreadable', at: null, age_seconds: null, outcome: null, reason: null };
  }
  const ageSeconds = Math.max(0, Math.round((now.getTime() - finishedAt.getTime()) / 1000));
  const outcome = parsed.outcome === 'success' || parsed.outcome === 'failed' ? parsed.outcome : null;
  return {
    state: ageSeconds > STALE_AFTER_SECONDS ? 'stale' : 'fresh',
    at: finishedAt.toISOString(),
    age_seconds: ageSeconds,
    outcome,
    reason: typeof parsed.reason === 'string' && parsed.reason ? parsed.reason : null,
  };
};
