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
/**
 * #257: the counter and its window in one round trip, in Lua rather than `MULTI ... EXPIRE key 60 NX`.
 *
 * `EXPIRE key 60 NX` is Redis 7.0+ syntax: on 6.2 the queued command is a syntax error, `EXEC` aborts, this module throws, and the middleware answered 503 for
 * every request in that bucket - a login outage caused by a cache version. The script does the same thing with commands 6.x has had for years, and keeps the
 * property `NX` was there for: the TTL is set on the first hit only, so the window is fixed and later hits cannot push it forward. A plain `EXPIRE` on every hit
 * would make the window sliding, which is why that shortcut is not taken.
 */
const INCR_WITH_WINDOW = `local n = redis.call('incr', KEYS[1])
if n == 1 or redis.call('ttl', KEYS[1]) < 0 then redis.call('expire', KEYS[1], ARGV[1]) end
return {n, redis.call('ttl', KEYS[1])}`;

export const hit = async (key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> => {
  const [count] = (await redis.eval(INCR_WITH_WINDOW, 1, key, windowSeconds)) as [number, number];
  const hits = Number(count);
  return { allowed: hits <= limit, remaining: Math.max(0, limit - hits) };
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
  const [count, ttl] = (await redis.eval(INCR_WITH_WINDOW, 1, key, windowSeconds)) as [number, number];
  const hits = Number(count);
  const resetSeconds = Number(ttl) > 0 ? Number(ttl) : windowSeconds;
  return { allowed: hits <= limit, remaining: Math.max(0, limit - hits), resetSeconds };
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
