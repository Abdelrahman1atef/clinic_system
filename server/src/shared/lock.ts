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

const COMPARE_AND_PEXPIRE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

/**
 * Audit 2026-10-19 (AUD-17): keeps a held lock alive for another `ttlMs` (compare-and-pexpire); `false` when `token` no longer
 * holds it — a long run checks this before each step and stops instead of overlapping the next run.
 */
export const extendLock = async (key: string, token: string, ttlMs: number): Promise<boolean> =>
  Number(await redis.eval(COMPARE_AND_PEXPIRE, 1, key, token, String(Math.max(1, Math.round(ttlMs))))) === 1;

/**
 * Audit 2026-10-19 (AUD-11): runs `fn` while holding `key`, always released afterwards; `{ held: false }` when someone else
 * holds it (the caller skips or refuses). Not reentrant — take it at an entry point, never in a helper it calls.
 */
export const withLock = async <T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<{ held: true; value: T } | { held: false }> => {
  const token = await tryLock(key, ttlMs);
  if (!token) return { held: false };
  try {
    return { held: true, value: await fn() };
  } finally {
    await unlock(key, token).catch(() => undefined);
  }
};
