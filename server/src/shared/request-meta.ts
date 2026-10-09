import type { Request } from 'express';

/**
 * 026 (R9, FR-013): the client's real address and user agent — Express's own `req.ip`, which already honours
 * `app.set('trust proxy', env.TRUST_PROXY)` (app.ts). With `TRUST_PROXY=0` (development, test) Express ignores
 * `X-Forwarded-For` entirely and reports the direct socket address, so a forged header from outside the proxy is
 * never trusted; with `TRUST_PROXY=N` it trusts exactly the configured number of hops. This is the *only* place in
 * `server/src` allowed to read the client address (`tests/architecture/security.test.ts` rule 1 enforces it).
 */
export const clientIp = (req: Request): string | null => req.ip ?? null;

export const userAgent = (req: Request): string | null => req.get('user-agent') ?? null;
