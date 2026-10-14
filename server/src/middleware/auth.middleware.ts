import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { errorResponse } from '../utils/response';
import { setContextActor } from '../shared/request-context';
import { revokedBefore } from '../modules/auth/auth.repository';
import { tenantRefusal } from './tenant-status.middleware';

export interface AuthUser {
  id: string;
  email: string;
  branch_id: string;
  organization_id: string;
  /** Role slugs at sign-in time (spec §6). Informational: grants are resolved per request by `requirePermission`. */
  roles: string[];
  /** 026 (R6): millisecond-precision issue time — compared against `auth:revoked-before:<user>` for immediate revocation. */
  iat_ms?: number;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

/**
 * Requires a valid `Authorization: Bearer <jwt>` header. Every failure
 * (missing, wrong scheme, malformed, bad signature, expired) answers with the
 * 401 envelope so callers cannot distinguish cases (FR-008). 026 (R6, FR-005): a token issued before the user's
 * sessions were revoked (deactivation, password change/reset, delete) is refused with 401 `errors.session_revoked`;
 * Redis being unreachable fails the route closed with 503 (sessions already require Redis — 005).
 */
export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return errorResponse(res, 401, 'errors.unauthorized');
  }

  const token = header.slice('Bearer '.length).trim();
  let user: AuthUser;
  try {
    user = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as AuthUser;
  } catch {
    return errorResponse(res, 401, 'errors.unauthorized');
  }
  // 027: a platform token never opens a clinic route, even if the two secrets were ever configured alike.
  if ((user as AuthUser & { aud?: unknown }).aud === 'platform') return errorResponse(res, 401, 'errors.unauthorized');

  try {
    const revokedAt = await revokedBefore(user.id);
    if (revokedAt !== null && (user.iat_ms === undefined || user.iat_ms < revokedAt)) {
      return errorResponse(res, 401, 'errors.session_revoked');
    }
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }

  req.user = user;
  setContextActor(user.organization_id, user.id);

  // 027 (MVP v1.22 §25 P11): the organisation's lifecycle status, checked on every authenticated clinic request.
  try {
    const refusal = await tenantRefusal(req, user);
    if (refusal) return errorResponse(res, refusal.status, refusal.key, { code: refusal.code });
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }
  return next();
};

/** Narrow helper for controllers: the authenticated user (routes always run `authenticate` first). */
export const currentUser = (req: Request): AuthUser => {
  const user = (req as AuthRequest).user;
  if (!user) {
    // Defensive: should be unreachable behind `authenticate`.
    throw Object.assign(new Error('errors.unauthorized'), { status: 401 });
  }
  return user;
};
