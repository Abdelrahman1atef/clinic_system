import { getClock } from '../api/dev-clock';
import { isApiError } from '../api/client';
import { setServiceRestarting } from '../api/connection';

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

/**
 * Issue #950: how long the boot probe waits for an answer. A proxy to a stopped API accepts the connection and then says
 * nothing at all, so without a limit the request never settles and nothing after it runs.
 */
export const DEV_CLOCK_TIMEOUT_MS = 4_000;

/** The API answered and this API simply has no dev clock (404, or a refusal): the service is up, the clock is not there. */
const answeredWithoutAClock = (error: unknown): boolean => isApiError(error) && error.status >= 400 && error.status < 500;

/**
 * Asks the API for the offset and installs it; any failure (404, offline, no answer) leaves real time.
 * Issue #950: the call is abandoned after `timeoutMs`, and an API that did not answer is recorded as such, so the page can
 * say the service is unreachable instead of showing nothing. A 404 is not that - the server answered.
 */
export const installDevClock = async ({ timeoutMs = DEV_CLOCK_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<number> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { offset_ms } = await getClock(controller.signal);
    installClientClock(offset_ms);
    return offset_ms;
  } catch (error) {
    if (!answeredWithoutAClock(error)) setServiceRestarting();
    return 0;
  } finally {
    clearTimeout(timer);
  }
};
