import { env } from '../config/env';
import type { RateLimitResult, WindowResult } from './rate-limit-types';
import type { LimiterStore } from './rate-limit.pg';

/**
 * 079 (the Postgres-only install): the rate limiter's seam.
 *
 * The hosted profile keeps the Redis counter; the local profile keeps the same counter in the database it already has. `LIMITER_STORE=postgres` selects the second,
 * and unset keeps the first, so the hosted deployment does not change in the same release as the local one.
 *
 * The contract every implementation must keep, unchanged from the Redis version:
 *
 * - a **fixed** window: the expiry is set when a window opens, and a hit inside it does not move it. A sliding window would give a caller a fresh allowance for as
 *   long as it kept trying, which makes a limit decorative;
 * - **every hit counts, refused ones included** - that is what makes a burst after the limit stay refused;
 * - one step per hit, so two workers hitting the same key at the same instant see 1 and 2, never 1 and 1.
 */
let cached: LimiterStore | null = null;

const limiter = (): LimiterStore => {
  if (!cached) {
    cached =
      env.LIMITER_STORE === 'postgres'
        ? // eslint-disable-next-line @typescript-eslint/no-var-requires
          (require('./rate-limit.pg') as typeof import('./rate-limit.pg')).postgresLimiter()
        : // eslint-disable-next-line @typescript-eslint/no-var-requires
          (require('./rate-limit.redis') as typeof import('./rate-limit.redis')).redisLimiter();
  }
  return cached;
};

/** Tests swap the store; production never calls this. */
export const setLimiter = (store: LimiterStore | null): void => {
  cached = store;
};

/**
 * 023 research R12 (MVP v1.18 §13 rule 19): a fixed-window counter shared by every process. Keys are chosen by the caller, e.g. `rl:msg:user:<id>:<minute>`
 * (30 / 60 s) and `rl:msg:patient:<id>:<local date>` (10 / day).
 */
export const hit = (key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> =>
  limiter().hit(key, limit, windowSeconds);

/**
 * 026 (R8, FR-007): like `hit`, but also reports how long until the window resets - the material the 429 envelope needs (`error.retry_after_seconds`, the
 * `Retry-After` header, the bilingual "try again in N minutes" message).
 */
export const hitWindow = (key: string, limit: number, windowSeconds: number): Promise<WindowResult> =>
  limiter().hitWindow(key, limit, windowSeconds);

/**
 * 026 (R8): reads the current count without incrementing it - used where a *different* call (e.g. a failed sign-in) is what increments the counter, so merely
 * checking it (an unrelated GET request, a retry) never counts against the limit by itself.
 */
export const peekWindow = (key: string, limit: number): Promise<WindowResult> => limiter().peekWindow(key, limit);

/**
 * Audit 2026-10-19 (AUD-22): gives back one hit taken with `hit`/`hitWindow` - an attempt that took its slot before it was checked and turned out right. Never
 * below zero, and never creates a counter.
 */
export const releaseWindow = (key: string): Promise<void> => limiter().releaseWindow(key);
