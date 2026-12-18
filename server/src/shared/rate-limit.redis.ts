import type Redis from 'ioredis';
import type { RateLimitResult, WindowResult } from './rate-limit-types';
import type { LimiterStore } from './rate-limit.pg';

/**
 * The hosted profile's rate limiter: the Redis implementation, moved out of `shared/rate-limit.ts` without changing the scripts or the contract.
 *
 * The scripts are the ones that were there. `INCR_WITH_WINDOW` sets the expiry on the first hit only, so the window is fixed and later hits cannot push it forward;
 * a plain `EXPIRE` on every hit would make it sliding, which is the failure mode that makes a limit decorative. `#257`: it is Lua rather than `MULTI ... EXPIRE
 * key 60 NX` because `NX` on `EXPIRE` is Redis 7.0+ syntax, and on 6.2 the queued command was a syntax error whose aborted `EXEC` answered 503 for every request in
 * that bucket.
 */
const INCR_WITH_WINDOW = `local n = redis.call('incr', KEYS[1])
if n == 1 or redis.call('ttl', KEYS[1]) < 0 then redis.call('expire', KEYS[1], ARGV[1]) end
return {n, redis.call('ttl', KEYS[1])}`;

const DECREMENT_IF_POSITIVE = "local n = tonumber(redis.call('get', KEYS[1]) or '0') if n > 0 then return redis.call('decr', KEYS[1]) else return 0 end";

export const redisLimiter = (): LimiterStore => {
  let client: Redis | null = null;
  const redis = (): Redis => {
    if (!client) {
      // Fetched here rather than at module load, so importing the limiter does not construct a client by itself.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      client = (require('../config/redis') as { default: Redis }).default;
    }
    return client;
  };

  return {
    kind: 'redis',

    async hitWindow(key, limit, windowSeconds) {
      const [count, ttl] = (await redis().eval(INCR_WITH_WINDOW, 1, key, windowSeconds)) as [number, number];
      const hits = Number(count);
      const resetSeconds = Number(ttl) > 0 ? Number(ttl) : windowSeconds;
      return { allowed: hits <= limit, remaining: Math.max(0, limit - hits), resetSeconds };
    },

    async hit(key, limit, windowSeconds): Promise<RateLimitResult> {
      const { allowed, remaining } = await this.hitWindow(key, limit, windowSeconds);
      return { allowed, remaining };
    },

    async peekWindow(key, limit): Promise<WindowResult> {
      const [raw, ttl] = await Promise.all([redis().get(key), redis().ttl(key)]);
      const count = raw ? Number(raw) : 0;
      return { allowed: count < limit, remaining: Math.max(0, limit - count), resetSeconds: ttl > 0 ? ttl : 0 };
    },

    async releaseWindow(key) {
      await redis().eval(DECREMENT_IF_POSITIVE, 1, key);
    },

    // Redis expires its own keys; there is nothing to sweep.
    sweepExpired: async () => 0,
  };
};
