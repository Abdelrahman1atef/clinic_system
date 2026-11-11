import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet, { type HelmetOptions } from 'helmet';
import cors from 'cors';
import { env } from '../config/env';
import { errorResponse } from '../utils/response';
import { isProductionDeployment } from '../shared/deployment';
import { isCustomDomainOrigin, isTenantOrigin } from '../shared/tenant-hosts';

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

/**
 * 034 (MVP v1.30 §25 L15): an origin the clinic app may call from — a configured one, or a live clinic address
 * (`<slug>.<APP_BASE_DOMAIN>` or an active custom domain). A lookup failure answers false (fail closed).
 */
export const isAllowedOrigin = async (origin: string): Promise<boolean> => {
  if (allowedOrigins().includes(origin)) return true;
  try {
    return await isTenantOrigin(origin);
  } catch {
    return false;
  }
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
  const candidate = origin ? originOf(origin) : null;
  if (!candidate || requestedWith !== SAME_SITE_HEADER_VALUE) return errorResponse(res, 403, 'errors.cross_site_request');
  void isAllowedOrigin(candidate).then((ok) => (ok ? next() : errorResponse(res, 403, 'errors.cross_site_request')), next);
};

/**
 * True when the origin names the host (and port) this request was addressed to, as the proxy forwarded it - `TRUST_PROXY` hops only. The SCHEME is not
 * compared: behind TLS termination Express sees http unless TRUST_PROXY covers every hop, and a wrong hop count must not sign every clinic user out.
 */
export const isOwnHost = (req: Request, origin: string): boolean => {
  try {
    return new URL(origin).host.toLowerCase() === String(req.host ?? '').toLowerCase();
  } catch {
    return false;
  }
};

/**
 * C2-09: `requireSameSiteRequest` plus, for a clinic address (a subdomain or custom domain - not the configured `CLIENT_URL` / `CORS_ORIGINS`), the
 * request's OWN origin: script running on one clinic's address (an XSS on a sibling subdomain) cannot drive refresh, logout or switch on another
 * clinic's host, even though both are live clinic origins. The cookie is host-only, so the legitimate browser always sends the host's own origin.
 */
export const requireOwnOrigin = (req: Request, res: Response, next: NextFunction) =>
  requireSameSiteRequest(req, res, (err?: unknown) => {
    if (err) return next(err);
    const candidate = originOf(req.get('origin') || req.get('referer') || '');
    if (candidate && (allowedOrigins().includes(candidate) || isOwnHost(req, candidate))) return next();
    return errorResponse(res, 403, 'errors.cross_site_request');
  });

/**
 * Audit 2026-10-19 (A1-3): a JSON body only (415 otherwise). A page on another site can post an HTML form (urlencoded or
 * multipart) without a preflight, so a sign-in reachable that way let any page a staff member opened use up the clinic
 * address's sign-in slots; a JSON request from another origin needs a preflight the CORS policy refuses.
 */
export const requireJsonBody = (req: Request, res: Response, next: NextFunction) =>
  req.is('application/json') ? next() : errorResponse(res, 415, 'errors.unsupported_media_type');

/** 027 (R5): the platform realm's cross-site guard — the console's own origin and its own marker header. */
export const PLATFORM_SAME_SITE_HEADER_VALUE = 'clinic-admin';

export const requirePlatformSameSite = (req: Request, res: Response, next: NextFunction) => {
  const origin = req.get('origin') || req.get('referer');
  const adminOrigin = originOf(env.ADMIN_URL);
  const originOk = !!origin && !!adminOrigin && originOf(origin) === adminOrigin;
  if (!originOk || req.get(SAME_SITE_HEADER) !== PLATFORM_SAME_SITE_HEADER_VALUE) {
    return errorResponse(res, 403, 'errors.cross_site_request');
  }
  return next();
};

// ---- US2 (R11, R12, FR-010–FR-012): the hardened front door every request passes through -------------------------

/**
 * `helmet`'s options for this API (R11, contracts/endpoints.md *Security headers*): no CSP allowance at all for
 * JSON responses (`fileResponse` overrides it with a sandboxed CSP for downloads), framing refused, type sniffing
 * refused, a strict referrer policy, `same-origin` cross-origin resource policy, and HSTS only for a real production
 * deployment (never in development/test/staging, where traffic is plain HTTP). Exported for a focused unit test of
 * the HSTS toggle without needing to flip `APP_ENV` on the whole running process.
 */
export const helmetOptions = (production: boolean): HelmetOptions => ({
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'no-referrer' },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  hsts: production ? { maxAge: 31536000, includeSubDomains: true } : false,
});

/** The one-line `Permissions-Policy` header of the contract — helmet 8 has no built-in directive for it. */
const PERMISSIONS_POLICY = 'camera=(), microphone=(self), geolocation=()';

/** 026 (R11, FR-011): every response — success, error or file — carries the baseline security headers. */
export const securityHeaders: RequestHandler[] = [
  helmet(helmetOptions(isProductionDeployment())),
  (_req, res, next) => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  },
];

/**
 * 026 (R12, FR-010): cross-origin reads are allowed only from `CLIENT_URL`'s origin and `CORS_ORIGINS` — any other
 * origin gets no CORS headers at all (the browser refuses the read; the request itself still reaches the route,
 * same as a same-origin call with no `Origin` header, e.g. curl or a server-to-server call).
 */
export const corsPolicy = (): RequestHandler =>
  cors((req, callback) => {
    const exposedHeaders = ['Content-Disposition']; // v1.63.16 (062 FR-053): the browser may read the file name the server chose from a cross-origin download.
    const origin = req.headers.origin;
    if (!origin) return callback(null, { origin: true, credentials: true, exposedHeaders });
    // 034 (§25 L15): configured origins plus live clinic addresses. C2-09: a custom domain's origin is allowed WITHOUT credentials (its app is same-origin).
    void isAllowedOrigin(origin).then(
      async (ok) => {
        if (!ok) return callback(null, { origin: false });
        const custom = await isCustomDomainOrigin(origin).catch(() => true); // fail closed: no credentials when unsure
        return callback(null, { origin: true, credentials: !custom, exposedHeaders });
      },
      () => callback(null, { origin: false })
    );
  });
