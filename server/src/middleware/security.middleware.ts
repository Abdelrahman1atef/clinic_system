import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { errorResponse } from '../utils/response';

/** `CLIENT_URL`'s origin plus every extra `CORS_ORIGINS` entry (026 R12) — shared with the CORS allowlist (US2). */
export const allowedOrigins = (): string[] => {
  const extra = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  let clientOrigin: string | undefined;
  try {
    clientOrigin = new URL(env.CLIENT_URL).origin;
  } catch {
    clientOrigin = undefined;
  }
  return [...new Set([clientOrigin, ...extra].filter((o): o is string => !!o))];
};

const originOf = (value: string): string | null => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

/** The non-simple header a cross-site page cannot send without a CORS preflight the allowlist refuses (026 R2). */
export const SAME_SITE_HEADER = 'x-requested-with';
export const SAME_SITE_HEADER_VALUE = 'clinic-web';

/**
 * 026 (R2): guards `POST /auth/refresh` and `POST /auth/logout` against cross-site request forgery. Requires the
 * request's `Origin` (or, when absent, `Referer`) to be one of the configured origins, *and* the
 * `X-Requested-With: clinic-web` header — both a same-site browser request and a forged cross-site one would need
 * to clear a CORS preflight to set that header, which the allowlist refuses. Neither condition changes any state;
 * a failure is a plain 403.
 */
export const requireSameSiteRequest = (req: Request, res: Response, next: NextFunction) => {
  const origin = req.get('origin') || req.get('referer');
  const requestedWith = req.get(SAME_SITE_HEADER);
  const allowed = allowedOrigins();
  const originOk = !!origin && allowed.includes(originOf(origin) ?? '');
  if (!originOk || requestedWith !== SAME_SITE_HEADER_VALUE) {
    return errorResponse(res, 403, 'errors.cross_site_request');
  }
  return next();
};
