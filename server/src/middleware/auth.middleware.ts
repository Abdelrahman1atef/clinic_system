import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { errorResponse } from '../utils/response';

export interface AuthUser {
  id: string;
  email: string;
  branch_id: string;
  organization_id: string;
  /** Role slugs at sign-in time (spec §6). Informational: grants are resolved per request by `requirePermission`. */
  roles: string[];
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

/**
 * Requires a valid `Authorization: Bearer <jwt>` header. Every failure
 * (missing, wrong scheme, malformed, bad signature, expired) answers with the
 * 401 envelope so callers cannot distinguish cases (FR-008).
 */
export const authenticate = (req: AuthRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return errorResponse(res, 401, 'errors.unauthorized');
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    req.user = jwt.verify(token, env.JWT_SECRET) as AuthUser;
    return next();
  } catch {
    return errorResponse(res, 401, 'errors.unauthorized');
  }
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
