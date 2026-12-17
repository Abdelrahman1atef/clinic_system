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
}

export const getStatus = async (): Promise<BackupStatus> => (await api.get<BackupStatus>('/backups/status')).data;
