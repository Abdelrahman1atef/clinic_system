import redis, { redisConfigured } from '../config/redis';
import { logger } from '../config/logger';

/**
 * 027 (MVP v1.22 §25 P27): a per-minute count of server errors (5xx) for the console's "errors in the last hour" tile.
 * One Redis key per UTC minute (`platform:errors:<minute>`), each expiring after two hours; the hour is the sum of the
 * last 60 keys. Counting never fails a request.
 */
const KEY_PREFIX = 'platform:errors:';
const TTL_SECONDS = 2 * 60 * 60;

const minuteOf = (at: Date): number => Math.floor(at.getTime() / 60_000);

export const countServerError = (at: Date = new Date()): void => {
  // #371: this is called from `errorResponse` for every 5xx, and it must be incapable of changing an answer. On a clinic's machine there is no Redis at all:
  // `multi()` refused, the refusal arrived as a rejection inside ioredis's own pipeline, and the 401 the person should have seen became a 500 with a
  // reference - every error answer on that installation. So: not asked for when there is no Redis, and a synchronous throw cannot escape either.
  if (!redisConfigured()) return;
  try {
    const key = `${KEY_PREFIX}${minuteOf(at)}`;
    const pending = redis.multi().incr(key).expire(key, TTL_SECONDS).exec();
    void Promise.resolve(pending).catch((err: unknown) => logger.warn('Could not count a server error', { error: (err as Error).message }));
  } catch (err) {
    logger.warn('Could not count a server error', { error: (err as Error).message });
  }
};

/** The number of 5xx answers in the last 60 minutes (0 when Redis cannot be read). */
export const errorsLastHour = async (now: Date = new Date()): Promise<number> => {
  const current = minuteOf(now);
  const keys = Array.from({ length: 60 }, (_, i) => `${KEY_PREFIX}${current - i}`);
  try {
    const values = await redis.mget(keys);
    return values.reduce((sum, value) => sum + (value ? Number(value) : 0), 0);
  } catch {
    return 0;
  }
};

const WEBHOOK_ERRORS_KEY = 'platform:webhook-errors';
const WEBHOOK_ERRORS_CAP = 100;

/**
 * 027 (P23): a webhook entry that no organisation owns (an unknown number) — kept as a short note (no payload, no
 * patient data) in a capped list for the console's health view. Never fails the webhook. 044 (audit MSG-01): a post to a
 * clinic's own address whose signature does not match its app secret is noted too (`invalid_signature`, the organisation)
 * — a wrong app secret used to fail silently.
 */
export const recordWebhookError = (
  phone_number_id: string | null,
  at: Date = new Date(),
  reason: 'unknown_number' | 'invalid_signature' = 'unknown_number',
  organization_id: string | null = null,
): void => {
  const note = JSON.stringify({ at: at.toISOString(), reason, phone_number_id, ...(organization_id ? { organization_id } : {}) });
  // #371: the same shape as `countServerError`, on a path whose contract is "never fails the webhook".
  if (!redisConfigured()) return;
  try {
    const pending = redis.multi().lpush(WEBHOOK_ERRORS_KEY, note).ltrim(WEBHOOK_ERRORS_KEY, 0, WEBHOOK_ERRORS_CAP - 1).exec();
    void Promise.resolve(pending).catch((err: unknown) => logger.warn('Could not record a webhook error', { error: (err as Error).message }));
  } catch (err) {
    logger.warn('Could not record a webhook error', { error: (err as Error).message });
  }
};

export const recentWebhookErrors = async (): Promise<Array<{ at: string; reason: string; phone_number_id: string | null; organization_id?: string }>> => {
  try {
    return (await redis.lrange(WEBHOOK_ERRORS_KEY, 0, WEBHOOK_ERRORS_CAP - 1)).map((n) => JSON.parse(n));
  } catch {
    return [];
  }
};
