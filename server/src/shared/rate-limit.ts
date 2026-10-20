import redis from '../config/redis';

export interface RateLimitResult {
  /** This hit is within the limit. */
  allowed: boolean;
  /** Hits left in the current window (0 once the limit is reached). */
  remaining: number;
}

/**
 * 023 research R12 (MVP v1.18 §13 rule 19): a fixed-window counter on the shared Redis client — `INCR`, and the
 * window's expiry set on the first hit (`EXPIRE … NX`, in the same transaction, so a counter is never left without
 * one). Keys are chosen by the caller, e.g. `rl:msg:user:<id>:<minute>` (30 / 60 s) and
 * `rl:msg:patient:<id>:<local date>` (10 / day). Every hit counts, refused ones included.
 */
export const hit = async (key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> => {
  const results = await redis.multi().incr(key).expire(key, windowSeconds, 'NX').exec();
  const [error, value] = results?.[0] ?? [new Error('rate limit transaction aborted'), null];
  if (error) throw error;
  const count = Number(value);
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
};

export interface WindowResult extends RateLimitResult {
  /** Seconds until the current window resets (0 when the key has no TTL yet — the first hit). */
  resetSeconds: number;
}

/**
 * 026 (R8, FR-007): like `hit`, but also reports how long until the window resets — the material the 429 envelope
 * needs (`error.retry_after_seconds`, `Retry-After` header, the bilingual "try again in N minutes" message).
 */
export const hitWindow = async (key: string, limit: number, windowSeconds: number): Promise<WindowResult> => {
  const results = await redis.multi().incr(key).expire(key, windowSeconds, 'NX').ttl(key).exec();
  const [incrError, incrValue] = results?.[0] ?? [new Error('rate limit transaction aborted'), null];
  if (incrError) throw incrError;
  const [, ttlValue] = results?.[2] ?? [null, -1];
  const count = Number(incrValue);
  const resetSeconds = Number(ttlValue) > 0 ? Number(ttlValue) : windowSeconds;
  return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetSeconds };
};

/**
 * 026 (R8): reads the current count without incrementing it — used where a *different* call (e.g. a failed
 * sign-in) is what increments the counter, so merely checking it (an unrelated GET request, a retry) never counts
 * against the limit by itself.
 */
export const peekWindow = async (key: string, limit: number): Promise<WindowResult> => {
  const [raw, ttl] = await Promise.all([redis.get(key), redis.ttl(key)]);
  const count = raw ? Number(raw) : 0;
  return { allowed: count < limit, remaining: Math.max(0, limit - count), resetSeconds: ttl > 0 ? ttl : 0 };
};

const DECREMENT_IF_POSITIVE = "local n = tonumber(redis.call('get', KEYS[1]) or '0') if n > 0 then return redis.call('decr', KEYS[1]) else return 0 end";

/**
 * Audit 2026-10-19 (AUD-22): gives back one hit taken with `hit`/`hitWindow` — an attempt that took its slot before it was
 * checked and turned out right. Never below zero, and never creates a counter.
 */
export const releaseWindow = async (key: string): Promise<void> => {
  await redis.eval(DECREMENT_IF_POSITIVE, 1, key);
};
