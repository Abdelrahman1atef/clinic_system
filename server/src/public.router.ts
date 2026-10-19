import express, { Router, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import i18next, { i18nMiddleware } from './config/i18n';
import { env } from './config/env';
import { accessLog } from './middleware/access-log.middleware';
import { rateLimit } from './middleware/rate-limit.middleware';
import { clientIp } from './shared/request-meta';
import { canonicalPhone } from './shared/phone';
import { issueChallenge, verifySolution } from './shared/pow';
import { errorResponse, successResponse } from './utils/response';

/**
 * 031 (MVP v1.26 §26 G14–G26, research R6): `/api/public` — the public site's and the sign-up pages' API. Outside both
 * realms: no token, no session, no audit middleware (lead events and service audit records instead). Mounted in app.ts
 * before the app's credentialed CORS policy, with its own: the public site's and the app's origins, never credentials.
 * Every write passes the bot check (`requirePow`) and the address limit; writes carrying a contact also pass a contact
 * limit. Answers never echo submitted data (G17).
 */
const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

const allowedOrigins = () => [originOf(env.PUBLIC_SITE_URL), originOf(env.CLIENT_URL)];

const router = Router();

router.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins().includes(origin)), credentials: false }));
router.use(i18nMiddleware.handle(i18next));
router.use(express.json({ limit: '32kb' }));
router.use(accessLog);

const addressKey = (req: Request) => clientIp(req) ?? 'unknown';

/** G16: every public write, per client address. */
export const publicAddressLimit = rateLimit({ bucket: 'public-address', limit: 20, windowSeconds: 60 * 60, key: addressKey, failOpen: false });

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

router.get('/challenge', (_req, res) => successResponse(res, issueChallenge()));

export default router;
