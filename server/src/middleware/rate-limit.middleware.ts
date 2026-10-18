import type { NextFunction, Request, Response } from 'express';
import { errorResponse } from '../utils/response';
import { logger } from '../config/logger';
import { logEvent } from '../shared/log/events';
import { clientIp } from '../shared/request-meta';
import { hitWindow, peekWindow, type WindowResult } from '../shared/rate-limit';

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
   * `true`: this call only *reads* the counter (`peekWindow`) — something else increments it (sign-in: only a
   * failed attempt counts, via `recordFailure`). Default `false`: every call through this middleware counts.
   */
  countOnly?: boolean;
}

/** Test-only limit overrides, keyed by bucket name — production code never calls this. */
const overrides = new Map<string, number>();
export const setLimitOverride = (bucket: string, limit: number | undefined): void => {
  if (limit === undefined) overrides.delete(bucket);
  else overrides.set(bucket, limit);
};

const minutesOf = (seconds: number): number => Math.max(1, Math.ceil(seconds / 60));

const refuse = (req: Request, res: Response, result: WindowResult, bucket: string) => {
  res.setHeader('Retry-After', String(result.resetSeconds));
  logEvent('rate_limit.hit', { bucket, ip: clientIp(req) ?? 'unknown' });
  return errorResponse(res, 429, 'errors.too_many_attempts', { retry_after_seconds: result.resetSeconds }, { minutes: minutesOf(result.resetSeconds) });
};

/**
 * 026 (R8, D5, FR-007): a fixed-window limiter per client address (or another subject). Buckets: `signin` (address,
 * failures only — this middleware only peeks; `auth.service` increments via `recordFailure`), `forgot` (address and
 * e-mail, both closed), `reset` (address, closed), `refresh` (address, closed), `api` (address, open — mounted after
 * the webhook router, before every `/api/v1` router), `import-preview` / `client-errors` (user, closed/open).
 */
export const rateLimit = (options: RateLimitOptions) => async (req: Request, res: Response, next: NextFunction) => {
  const limit = overrides.get(options.bucket) ?? options.limit;
  const redisKey = `rl:${options.bucket}:${options.key(req)}`;
  try {
    const result = options.countOnly ? await peekWindow(redisKey, limit) : await hitWindow(redisKey, limit, options.windowSeconds);
    if (!result.allowed) return refuse(req, res, result, options.bucket);
    return next();
  } catch (err) {
    logger.warn('Rate limit check failed', { bucket: options.bucket, error: (err as Error).message });
    if (options.failOpen) return next();
    return errorResponse(res, 503, 'errors.service_unavailable');
  }
};

/** Called by `auth.service` on a failed sign-in only (successful sign-ins never count towards the address limit). */
export const recordFailure = async (bucket: string, subject: string, windowSeconds: number, limit: number): Promise<void> => {
  const redisLimit = overrides.get(bucket) ?? limit;
  await hitWindow(`rl:${bucket}:${subject}`, redisLimit, windowSeconds);
};
