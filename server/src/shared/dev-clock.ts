/**
 * Development-only clock shift (feature 055). `installDevClock` swaps `globalThis.Date` for a Proxy over the real
 * constructor: `new Date()` with no arguments, `Date.now()` and `Date()` called as a function answer real time plus an
 * offset; every other form behaves exactly as the real one. Timers, `performance.now()`, Redis TTLs and database
 * defaults stay on real time. Imported only by `server.ts` and `modules/dev` (tests/architecture/dev-clock.test.ts).
 */
const RealDate = globalThis.Date;
let offsetMs = 0;
let installed = false;

const shiftedNow = (): number => RealDate.now() + offsetMs;

const proxy = new Proxy(RealDate, {
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget);
  },
  apply() {
    return new RealDate(shiftedNow()).toString();
  },
  get(target, prop, receiver) {
    if (prop === 'now') return shiftedNow;
    return Reflect.get(target, prop, receiver === proxy ? target : receiver);
  },
});

export const devClockOffset = (): number => offsetMs;

export const setDevClockOffset = (ms: number): void => {
  offsetMs = ms;
};

/** Idempotent: a second call only updates the offset. */
export const installDevClock = (ms: number): void => {
  offsetMs = ms;
  if (installed) return;
  globalThis.Date = proxy as unknown as DateConstructor;
  installed = true;
};

/** Restores the real constructor and a zero offset (tests, and the DELETE route). */
export const uninstallDevClock = (): void => {
  offsetMs = 0;
  if (!installed) return;
  globalThis.Date = RealDate;
  installed = false;
};
