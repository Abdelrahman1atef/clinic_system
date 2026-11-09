import { env } from '../config/env';

/**
 * The clock a tick CLI (`trials-tick`, `billing-tick`, `lifecycle-tick`, `communication-tick`, `campaign-tick`, `einvoice-tick`) runs at: now, or the `--at` the operator gave.
 * A past `--at` replays a missed run and is allowed everywhere; a FUTURE one would make a production run act early - renew subscriptions, delete clinics, send
 * reminders - so production refuses it (audit T3, todo-later 666). A minute of clock skew is tolerated.
 */
export const FUTURE_TOLERANCE_MS = 60_000;

/** Same reading as config/env.ts isProductionLike: `APP_ENV=staging` (the e2e stack, which runs NODE_ENV=production and moves the clock on purpose) is exempt. */
export const isProductionRun = (): boolean => env.APP_ENV === 'production' || (env.NODE_ENV === 'production' && env.APP_ENV !== 'staging');

export const tickTime = (at: string | undefined, example: string, current: Date = new Date(), production: boolean = isProductionRun()): { now: Date } | { error: string } => {
  if (at === undefined) return { now: current };
  const now = new Date(at);
  if (Number.isNaN(now.getTime())) return { error: `--at must be an ISO date and time, e.g. ${example} (got "${at}")` };
  if (production && now.getTime() > current.getTime() + FUTURE_TOLERANCE_MS) {
    return { error: `--at ${now.toISOString()} is in the future: a production run never acts ahead of the clock (a past --at replays a missed run)` };
  }
  return { now };
};
