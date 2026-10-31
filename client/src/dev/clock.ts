import { getClock } from '../api/dev-clock';

/**
 * DEVELOPMENT ONLY (feature 055): shifts the browser clock by the API dev-clock offset so both agree on today.
 * `main.tsx` imports this dynamically inside `if (import.meta.env.DEV)`, so a production build carries none of it.
 * Same Proxy as the server's `shared/dev-clock.ts`: only `new Date()`, `Date.now()` and `Date()` move.
 */
const RealDate = globalThis.Date;
let offsetMs = 0;

const shiftedNow = () => RealDate.now() + offsetMs;

const proxy: DateConstructor = new Proxy(RealDate, {
  construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget),
  apply: () => new RealDate(shiftedNow()).toString(),
  get: (target, prop, receiver) => (prop === 'now' ? shiftedNow : Reflect.get(target, prop, receiver === proxy ? target : receiver)),
});

export const installClientClock = (ms: number): void => {
  offsetMs = ms;
  globalThis.Date = ms === 0 ? RealDate : proxy;
};

/** The offset currently applied (0 when real time). */
export const clientClockOffset = (): number => offsetMs;

/** Asks the API for the offset and installs it; any failure (404, offline) leaves real time. */
export const installDevClock = async (): Promise<number> => {
  try {
    const { offset_ms } = await getClock();
    installClientClock(offset_ms);
    return offset_ms;
  } catch {
    return 0;
  }
};
