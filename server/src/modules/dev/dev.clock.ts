import redisClient from '../../config/redis';
import { devClockOffset, installDevClock, setDevClockOffset, uninstallDevClock } from '../../shared/dev-clock';
import { logEvent } from '../../shared/log/events';
import { DEV_CLOCK_REDIS_KEY } from './dev.constants';

const DAY_MS = 86_400_000;

export interface DevClockState {
  offset_ms: number;
  now: string;
  today: string;
}

/** The API process's calendar day (local components, like the rest of the dev tooling). */
const localDay = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const stateNow = (): DevClockState => {
  const now = new Date();
  return { offset_ms: devClockOffset(), now: now.toISOString(), today: localDay(now) };
};

/** Server start (enabled only): the stored offset, 0 when absent. */
export const startDevClock = async (): Promise<void> => {
  const stored = Number(await redisClient.get(DEV_CLOCK_REDIS_KEY));
  installDevClock(Number.isFinite(stored) ? stored : 0);
};

export const readClock = (): DevClockState => stateNow();

const apply = async (offsetMs: number): Promise<DevClockState> => {
  if (offsetMs === 0) {
    uninstallDevClock();
    await redisClient.del(DEV_CLOCK_REDIS_KEY);
  } else {
    installDevClock(offsetMs);
    setDevClockOffset(offsetMs);
    await redisClient.set(DEV_CLOCK_REDIS_KEY, String(offsetMs));
  }
  logEvent('dev.clock_changed', { offset_ms: offsetMs });
  return stateNow();
};

export const setClockOffset = (offsetMs: number): Promise<DevClockState> => apply(offsetMs);

/** Moves the clock to `date` (YYYY-MM-DD), keeping the time of day: the offset is a whole number of days from the real day. */
export const setClockDate = (date: string): Promise<DevClockState> => {
  const real = new Date(Date.now() - devClockOffset());
  const realDay = Date.UTC(real.getFullYear(), real.getMonth(), real.getDate());
  const [y, m, d] = date.split('-').map(Number);
  return apply(Math.round((Date.UTC(y, m - 1, d) - realDay) / DAY_MS) * DAY_MS);
};

export const resetClock = (): Promise<DevClockState> => apply(0);
