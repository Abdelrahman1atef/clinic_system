import { displayApi } from './client';
import type { CallEntry, CallMode } from './appointments';

/**
 * 044 (MVP v1.42 §8 rule 26; audit 2026-10-25 TEN-01): the waiting-hall screen reads the calls with its display link's key —
 * never a staff session. The key arrives once in the link's `#key=` and is kept in this browser for the next start.
 */
export const DISPLAY_KEY_STORAGE = 'clinic.waiting-display.key';

/** A call as the hall screen gets it — no caller. */
export type HallCall = Omit<CallEntry, 'called_by_id'>;

export const calls = async (key: string): Promise<{ call_mode: CallMode; calls: HallCall[] }> =>
  (await displayApi.get<{ call_mode: CallMode; calls: HallCall[] }>('/appointments/calls', { headers: { Authorization: `Display ${key}` } })).data;
