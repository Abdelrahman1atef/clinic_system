import api from './client';

/** Feature 055 (development only): the API dev clock. 404 when the server does not offer it. */
export interface DevClock {
  offset_ms: number;
  now: string;
  today: string;
}

const SAME_SITE = { 'X-Requested-With': 'clinic-web' };

/** Issue #950: the boot probe passes a signal so a request nobody answered can be abandoned (see `dev/clock.ts`). */
export const getClock = async (signal?: AbortSignal): Promise<DevClock> => (await api.get<DevClock>('/dev/clock', { headers: SAME_SITE, signal })).data;
export const setClockDate = async (date: string): Promise<DevClock> => (await api.put<DevClock>('/dev/clock', { date }, { headers: SAME_SITE })).data;
export const setClockOffset = async (offset_ms: number): Promise<DevClock> => (await api.put<DevClock>('/dev/clock', { offset_ms }, { headers: SAME_SITE })).data;
export const resetClock = async (): Promise<DevClock> => (await api.delete<DevClock>('/dev/clock', { headers: SAME_SITE })).data;
