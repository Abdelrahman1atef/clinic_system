import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from './rate-limit.middleware';
import { clientIp } from '../shared/request-meta';
import { canonicalPhone } from '../shared/phone';
import { verifySolution } from '../shared/pow';
import { errorResponse } from '../utils/response';

/** 031 (MVP v1.26 §26 G15–G16, research R5–R6): the public writes' bot check and limits. */
const addressKey = (req: Request) => clientIp(req) ?? 'unknown';

/** G16: every public write, per client address. */
export const publicAddressLimit = rateLimit({ bucket: 'public-address', limit: 20, windowSeconds: 60 * 60, key: addressKey, failOpen: false });

/** C3-04: every public read and write, per address, per minute - the cached catalogue, the tenant-host look-ups, the challenge. */
export const publicReadLimit = rateLimit({ bucket: 'public-read', limit: 240, windowSeconds: 60, key: addressKey, failOpen: true });

/** G20: the site's statistics — 300 an hour per address, no bot check; a Redis outage drops events rather than refusing pages. */
export const publicEventsLimit = rateLimit({ bucket: 'public-events', limit: 300, windowSeconds: 60 * 60, key: addressKey, failOpen: true });

/** The contact a write is about — the normalised e-mail, else the canonical phone with the given country. */
export const contactOf = (req: Request): string => {
  const body = req.body as Record<string, unknown> | undefined;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email) return `e:${email}`;
  const phone = typeof body?.phone === 'string' ? canonicalPhone(body.phone, typeof body?.country === 'string' ? body.country : null) : null;
  return phone ? `p:${phone}` : `a:${addressKey(req)}`;
};

/** G16: a per-contact window (requests 5 a day, sign-ups 3 an hour). */
export const publicContactLimit = (bucket: string, limit: number, windowSeconds: number) =>
  rateLimit({ bucket, limit, windowSeconds, key: contactOf, failOpen: false });

/** G15: the solved proof-of-work puzzle travels as `pow`; a missing, wrong, expired or reused one is refused. */
export const requirePow = async (req: Request, res: Response, next: NextFunction) => {
  const pow = (req.body as { pow?: unknown } | undefined)?.pow;
  if (await verifySolution(pow as Parameters<typeof verifySolution>[0])) return next();
  const message = typeof req.t === 'function' ? req.t('errors.challenge_invalid') : 'errors.challenge_invalid';
  return errorResponse(res, 400, 'errors.challenge_invalid', [{ field: 'pow', message }]);
};
