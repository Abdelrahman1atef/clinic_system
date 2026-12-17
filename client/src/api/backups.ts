import api from './client';

/**
 * T071-02 (079 WP-05): what the backup container recorded about its runs, read by the clinic's own data screen. `health` is decided by the
 * server (`backup.service.ts`), not here: the screen shows a verdict, it does not invent one from an age.
 */
export type BackupHealth = 'ok' | 'late' | 'failing' | 'unknown';

export interface BackupStatus {
  health: BackupHealth;
  last_success: { finished_at: string; age_seconds: number; target_kind: string } | null;
  last_failure: { finished_at: string; age_seconds: number; reason: string; detail: string | null } | null;
  runs_recorded: number;
  expected_interval_hours: number;
  stale_after_hours: number;
  /** T036-02: how much data a restore right now would lose, the target it is measured against, and whether it is inside it. */
  rpo_seconds: number | null;
  rpo_target_seconds: number;
  rpo_within_target: boolean | null;
  clock_skew: boolean;
}

/**
 * A status readout must never hang the screen that shows it. Without a deadline, a request the server never answers leaves the card on a skeleton
 * for as long as the tab is open - and an owner reads that as "still loading", not as "broken". Eight seconds is long enough for a cold API and
 * short enough that they see the failure while they are still looking at it.
 */
export const STATUS_TIMEOUT_MS = 8000;

export const getStatus = async (): Promise<BackupStatus> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
  try {
    return (await api.get<BackupStatus>('/backups/status', { signal: controller.signal })).data;
  } finally {
    clearTimeout(timer);
  }
};
