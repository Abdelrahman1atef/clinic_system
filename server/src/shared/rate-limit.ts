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
