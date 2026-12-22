import redis from '../../config/redis';
import { logger } from '../../config/logger';

/**
 * 027 (MVP v1.22 §25 P24, research R9): one clinic's large campaign must not starve the others on the shared send queue.
 * Each organisation has a count of its messages in flight (`messages:inflight:<org>`); a job's BullMQ priority is that
 * count at the moment it is added (capped), so a clinic with a deep backlog sends behind a clinic with a short one while
 * the order inside one clinic stays first come, first served. The count expires on its own, so a lost decrement can only
 * cost fairness for a day, never block sending.
 */
export const INFLIGHT_PREFIX = 'messages:inflight:';
export const PRIORITY_CAP = 1000;
const TTL_SECONDS = 24 * 60 * 60;

/** BullMQ priorities start at 1 (0 means none); the base is what was already in flight, `index` the job's place in this batch. */
export const priorityFor = (base: number, index = 0): number => Math.min(base + index, PRIORITY_CAP) + 1;

/** Adds `count` to the organisation's in-flight total and returns the total BEFORE the addition. Never fails an enqueue. */
export const reserve = async (organization_id: string, count: number): Promise<number> => {
  try {
    const key = `${INFLIGHT_PREFIX}${organization_id}`;
    const after = await redis.incrby(key, count);
    await redis.expire(key, TTL_SECONDS);
    return Math.max(0, after - count);
  } catch (err) {
    logger.warn('Could not read the in-flight count', { error: (err as Error).message });
    return 0;
  }
};

/** One message of the organisation has left the queue (sent, skipped or finally failed). The count never goes below 0. */
export const release = async (organization_id: string): Promise<void> => {
  try {
    const key = `${INFLIGHT_PREFIX}${organization_id}`;
    if ((await redis.decr(key)) < 0) await redis.set(key, 0, 'EX', TTL_SECONDS);
  } catch (err) {
    logger.warn('Could not release the in-flight count', { error: (err as Error).message });
  }
};

/**
 * #370: the only one of the three that used to throw. A clinic's machine has no Redis, and the queue asks this for every job it adds - so a missing store
 * stopped a send rather than costing it its place in the order. A count that cannot be read is zero: no backlog, no fairness, and the message still goes.
 */
export const inflightOf = async (organization_id: string): Promise<number> => {
  try {
    return Number((await redis.get(`${INFLIGHT_PREFIX}${organization_id}`)) ?? 0);
  } catch (err) {
    logger.warn('Could not read the in-flight count', { error: (err as Error).message });
    return 0;
  }
};
