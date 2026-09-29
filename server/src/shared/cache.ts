import redis from '../config/redis';
import { logger } from '../config/logger';

/**
 * Small read-through cache on the shared Redis client (spec §8 "Redis Caching Strategy").
 * A cache failure never fails the request — the loader result is returned regardless.
 */
export const remember = async <T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> => {
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
  } catch (err) {
    logger.warn('Cache read failed', { key, error: (err as Error).message });
  }
  const value = await loader();
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (err) {
    logger.warn('Cache write failed', { key, error: (err as Error).message });
  }
  return value;
};

/** Deletes every key starting with `prefix` (SCAN-based, safe on large keyspaces). */
export const invalidatePrefix = async (prefix: string): Promise<void> => {
  try {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== '0');
  } catch (err) {
    logger.warn('Cache invalidation failed', { prefix, error: (err as Error).message });
  }
};

/** The Redis key prefixes that hold a branch's calendar/availability reads (appointments + slot lists). */
export const availabilityPrefixes = (branchId: string): [string, string] => [`appt:${branchId}:`, `slots:${branchId}:`];

/** Clears every cached availability read of a branch (calendar, today, slots). Never throws. */
export const invalidateAvailability = async (branchId: string): Promise<void> => {
  await Promise.all(availabilityPrefixes(branchId).map((prefix) => invalidatePrefix(prefix)));
};
