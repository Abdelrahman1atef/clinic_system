import type { NextFunction, Request, Response } from 'express';
import { errorResponse } from '../utils/response';
import { logger } from '../config/logger';
import { logEvent } from '../shared/log/events';
import { clientIp } from '../shared/request-meta';
import { AppError } from '../shared/errors';
import { hitWindow, peekWindow, releaseWindow } from '../shared/rate-limit';
// The type lives with the implementations, not with the facade: importing it from `shared/rate-limit` worked only while the facade re-exported it, and a type that
// moves between modules should move in one place.
import type { WindowResult } from '../shared/rate-limit-types';

export interface RateLimitOptions {
  /** Named only for the key prefix and for a test-only override (`setLimitOverride`). */
  bucket: string;
  /** Overridable at runtime by `setLimitOverride` (tests lower it instead of waiting out real windows). */
  limit: number;
  windowSeconds: number;
  /** The subject the window is counted per — usually the client address; `forgot-password` also keys by e-mail. */
  key: (req: Request) => string;
  /** Redis down: `true` keeps serving (the general API ceiling), `false` refuses with 503 (the auth buckets — they
   * guard credentials and must fail closed, 026 §21 edge case "Redis is down"). */
  failOpen: boolean;
  /**
   * `true`: this call only *reads* the counter (`peekWindow`) — something else increments it (sign-in: the service
   * takes a slot with `takeSlot` before checking a guess and gives it back when the guess was right). Default `false`:
   * every call through this middleware counts.
   */
  countOnly?: boolean;
  /**
   * #921: the sentence this bucket's refusal is written in. The default is the credential one, because every bucket used to share it and
   * the sign-in, forgot, reset and recovery buckets are the ones that mean it. A bucket that is not guarding a credential - the general
   * ceiling, the webhook ceiling, the session refresh - must not say "too many attempts": on a page a person is working in, that reads as
   * "your password is being throttled", which is both wrong and alarming. Default `errors.too_many_attempts`.
   */
  messageKey?: string;
}

/** Test-only limit overrides, keyed by bucket name — production code never calls this. */
const overrides = new Map<string, number>();
export const setLimitOverride = (bucket: string, limit: number | undefined): void => {
  if (limit === undefined) overrides.delete(bucket);
  else overrides.set(bucket, limit);
};

const minutesOf = (seconds: number): number => Math.max(1, Math.ceil(seconds / 60));

/**
 * #257: the bucket that keeps a limit while Redis is unreachable - in-process, per instance, coarse by design. It exists so a Redis hiccup cannot lock a clinic
 * out of its own system while a guess is still slowed down. It is not a replacement for the shared counter, and every use says so in the log (`source: 'fallback'`).
 */
export const fallbackBucket = {
  counts: new Map<string, { count: number; resetAt: number }>(),
  /** Bounded on purpose: this map lives in the path that protects sign-in, and an unbounded map there is a slow outage of its own. */
  maxEntries: 10_000,
  /**
   * Counts a hit against the per-instance bucket. When the map is full of *live* entries the newcomer is refused rather than the oldest being forgotten: dropping
   * a live entry hands that address a fresh allowance, which is a limit reset for exactly the attacker this bucket exists to slow while Redis is down.
   */
  consume(key: string, limit: number, windowSeconds: number, now = Date.now()): { allowed: boolean; resetSeconds: number } {
    const entry = this.counts.get(key);
    if (!entry || entry.resetAt <= now) {
      if (!entry && this.counts.size >= this.maxEntries) {
        this.evictExpired(now);
        if (this.counts.size >= this.maxEntries) return { allowed: false, resetSeconds: windowSeconds };
      }
      const resetAt = now + windowSeconds * 1000;
      this.counts.set(key, { count: 1, resetAt });
      return { allowed: 1 <= limit, resetSeconds: windowSeconds };
    }
    entry.count += 1;
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: entry.count <= limit, resetSeconds };
  },
  /** Frees the space of windows that have already closed, and only those. A live entry is never dropped. */
  evictExpired(now = Date.now()): void {
    for (const [key, entry] of this.counts) if (entry.resetAt <= now) this.counts.delete(key);
  },
  reset(): void {
    this.counts.clear();
    this.maxEntries = 10_000;
  },
};

const refuse = (req: Request, res: Response, result: WindowResult, bucket: string, messageKey = 'errors.too_many_attempts') => {
  res.setHeader('Retry-After', String(result.resetSeconds));
  logEvent('rate_limit.hit', { bucket, ip: clientIp(req) ?? 'unknown' });
  // #921: the seconds are passed as well as the minutes. `minutesOf` rounds up and floors at 1, so a three-second wait used to read
  // "try again in 1 minutes" - a sentence that is wrong about the time and wrong about the number. The non-credential sentences use
  // `{{seconds}}` and say nothing about minutes at all.
  return errorResponse(
    res,
    429,
    messageKey,
    { retry_after_seconds: result.resetSeconds },
    { minutes: minutesOf(result.resetSeconds), seconds: result.resetSeconds },
  );
};

/**
 * 026 (R8, D5, FR-007): a fixed-window limiter per client address (or another subject). Buckets: `signin` (address,
 * failures only — this middleware only peeks; `auth.service` counts via `takeSlot`/`releaseSlot`), `forgot` (address and
 * e-mail, both closed), `reset` (address, closed), `refresh` (address, closed), `api` (address, open — mounted after
 * the webhook router, before every `/api/v1` router), `import-preview` / `client-errors` (user, closed/open).
 */
export const rateLimit = (options: RateLimitOptions) => async (req: Request, res: Response, next: NextFunction) => {
  const limit = overrides.get(options.bucket) ?? options.limit;
  const redisKey = `rl:${options.bucket}:${options.key(req)}`;
  try {
    const result = options.countOnly ? await peekWindow(redisKey, limit) : await hitWindow(redisKey, limit, options.windowSeconds);
    if (!result.allowed) return refuse(req, res, result, options.bucket, options.messageKey);
    return next();
  } catch (err) {
    // #257: a limiter that cannot reach Redis must not lock the clinic out. `logger.warn` alone is not enough - the level has to be one the tests see, or this
    // stays invisible until a clinic cannot sign in.
    logger.warn('Rate limit check failed', { bucket: options.bucket, error: (err as Error).message });
    if (options.failOpen) return next();
    // The credential buckets fail closed on the *decision*, not on the door: a coarse per-instance bucket keeps a limit while Redis is down, so a guess is still
    // slowed, and a clinic can still sign in. Without this a Redis hiccup was a login outage.
    const fallback = fallbackBucket.consume(redisKey, limit, options.windowSeconds);
    if (!fallback.allowed) {
      res.setHeader('Retry-After', String(fallback.resetSeconds));
      logEvent('rate_limit.hit', { bucket: options.bucket, ip: clientIp(req) ?? 'unknown', source: 'fallback' });
      // A distinct code, because this refusal is not the normal limit: the limiter is running on its degraded path and the reader (and the logs) should see that.
      return errorResponse(res, 429, 'errors.rate_limit_unavailable', { retry_after_seconds: fallback.resetSeconds }, { minutes: minutesOf(fallback.resetSeconds) });
    }
    return next();
  }
};

/**
 * Audit 2026-10-19 (AUD-22): a guess takes its slot in a `countOnly` bucket *before* it is checked — the middleware only
 * peeks, so every request of a parallel burst used to pass it and be checked before any failure was counted. Over the
 * limit: 429 `errors.too_many_attempts`, the guess never checked; Redis unreachable: the per-instance fallback bucket decides, and refuses with
 * `errors.rate_limit_unavailable` - never "service unavailable", which was a login outage wearing a rate limit's clothes (#257). A guess
 * that turns out right gives its slot back with `releaseSlot` (successful sign-ins never count).
 */
export const takeSlot = async (bucket: string, subject: string, windowSeconds: number, limit: number): Promise<void> => {
  let result: WindowResult;
  try {
    result = await hitWindow(`rl:${bucket}:${subject}`, overrides.get(bucket) ?? limit, windowSeconds);
  } catch (err) {
    // #257: the same rule as the middleware - a sign-in must not become impossible because the cache hiccupped. The fallback counts it locally and refuses only
    // when the coarse per-instance limit is genuinely reached.
    logger.warn('Rate limit slot could not be taken', { bucket, error: (err as Error).message });
    const fallback = fallbackBucket.consume(`rl:${bucket}:${subject}`, overrides.get(bucket) ?? limit, windowSeconds);
    if (!fallback.allowed) throw new AppError(429, 'errors.rate_limit_unavailable');
    return;
  }
  if (result.allowed) return;
  logEvent('rate_limit.hit', { bucket, ip: subject });
  throw new AppError(429, 'errors.too_many_attempts', { retry_after_seconds: result.resetSeconds }, { minutes: minutesOf(result.resetSeconds) });
};

export const releaseSlot = async (bucket: string, subject: string): Promise<void> => {
  try {
    await releaseWindow(`rl:${bucket}:${subject}`);
  } catch (err) {
    logger.warn('Rate limit slot could not be released', { bucket, error: (err as Error).message });
  }
};
