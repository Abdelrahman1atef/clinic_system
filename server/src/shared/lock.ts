import { randomUUID } from 'crypto';
import redis from '../config/redis';

/**
 * 024 research R9: a short-lived lock on the shared Redis client, so only one campaign runner works on an organisation
 * at a time (`campaign:org:<id>`, 55 s — a minute's tick). `tryLock` is `SET key <token> NX PX <ttl>`: it returns the
 * holder's token, or `null` when someone else holds the key. `unlock` deletes the key only if it still holds that token
 * (compare-and-delete in one Lua call), so a holder whose lock expired never frees the next holder's. The expiry frees a
 * lock whose holder crashed.
 */
export const tryLock = async (key: string, ttlMs: number): Promise<string | null> => {
  const token = randomUUID();
  const result = await redis.set(key, token, 'PX', Math.max(1, Math.round(ttlMs)), 'NX');
  return result === 'OK' ? token : null;
};

const COMPARE_AND_DELETE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/** Frees the lock if `token` still holds it; `true` when it did. */
export const unlock = async (key: string, token: string): Promise<boolean> => Number(await redis.eval(COMPARE_AND_DELETE, 1, key, token)) === 1;
