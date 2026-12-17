import api from './client';

/**
 * T038-02 (079 WP-05): custody of the backup key, read only. Two categories, kept apart on purpose: `proven` is what this installation checked
 * itself, `attested` is what the clinic says. A `null` means "not checked" or "not said", never "no" - and the screen must say so in those words
 * rather than turning it into a status.
 */
export type CustodyState = 'held' | 'unverified' | 'lost';

export interface CustodyView {
  state: CustodyState;
  proven: { recipient: string | null; recipient_matches_backup_env: boolean | null; recovery_performed_at: string | null };
  attested: {
    second_copy: boolean | null;
    second_copy_place: string | null;
    holder_primary: string | null;
    holder_second: string | null;
    checked_at: string | null;
  };
  last_change_at: string | null;
  last_drill_at: string | null;
  lost_reason: string | null;
}

/** Same deadline as the backup status: a readout must not hold up the page it sits on. */
export const CUSTODY_TIMEOUT_MS = 8000;

export const getCustody = async (): Promise<CustodyView> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CUSTODY_TIMEOUT_MS);
  try {
    return (await api.get<CustodyView>('/backup-key/custody', { signal: controller.signal })).data;
  } finally {
    clearTimeout(timer);
  }
};
