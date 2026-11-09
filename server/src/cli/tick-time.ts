import { env } from '../config/env';

/**
 * The clock a tick CLI (`trials-tick`, `billing-tick`, `lifecycle-tick`, `communication-tick`, `campaign-tick`, `einvoice-tick`) runs at: now, or the `--at` the operator gave.
 * A past `--at` replays a missed run and is allowed everywhere; a FUTURE one would make a production run act early - renew subscriptions, delete clinics, send
 * reminders - so production refuses it (audit T3, todo-later 666). A minute of clock skew is tolerated.
 */
export const FUTURE_TOLERANCE_MS = 60_000;

/**
 * Production means `APP_ENV=production` (config/env.ts defaults APP_ENV to production under NODE_ENV=production, so an unlabelled production process still counts).
 * NODE_ENV is deliberately not read: the e2e / staging stack runs NODE_ENV=production with `APP_ENV=staging` and moves the clock on purpose.
 */
export const isProductionRun = (vars: Pick<typeof env, 'APP_ENV' | 'NODE_ENV'> = env): boolean => vars.APP_ENV === 'production';

export const tickTime = (at: string | undefined, example: string, current: Date = new Date(), production: boolean = isProductionRun()): { now: Date } | { error: string } => {
  if (at === undefined) return { now: current };
  const now = new Date(at);
  if (Number.isNaN(now.getTime())) return { error: `--at must be an ISO date and time, e.g. ${example} (got "${at}")` };
  if (production && now.getTime() > current.getTime() + FUTURE_TOLERANCE_MS) {
    return { error: `--at ${now.toISOString()} is in the future: a production run never acts ahead of the clock (a past --at replays a missed run)` };
  }
  return { now };
};
