import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { newReference, runWithContext } from '../shared/request-context';

/** 029 (R4, FR-006): the shape a trusted proxy's `X-Request-Id` must already have to be reused as-is. */
const TRUSTED_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;

/**
 * 026 (R13, FR-018): the very first middleware. Opens a request context carrying a reference, sets it on the
 * response as `X-Request-Id` immediately (so it is present even if a later middleware throws before routing), and
 * runs the rest of the chain inside it so `errorResponse` and the logger can read it back.
 *
 * 029 (R4, FR-006): a browser can never choose the reference — only a hop `TRUST_PROXY` trusts may, and only with a
 * well-formed value (8–64 of `[A-Za-z0-9._-]`, starting with a letter or digit); anything else (missing, too long,
 * containing a line break or other shape) is replaced by a fresh one and never echoed back or logged.
 */
export const requestContext = (req: Request, res: Response, next: NextFunction) => {
  const incoming = env.TRUST_PROXY > 0 ? req.headers['x-request-id'] : undefined;
  const value = typeof incoming === 'string' ? incoming : Array.isArray(incoming) ? incoming[0] : undefined;
  const requestId = value && TRUSTED_REFERENCE.test(value) ? value : newReference();
  res.setHeader('X-Request-Id', requestId);
  runWithContext({ requestId }, next);
};
