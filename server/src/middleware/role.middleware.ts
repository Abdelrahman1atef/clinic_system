import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';
import { errorResponse } from '../utils/response';

/**
 * Role gate. Real role data reaches the JWT in feature 002 (rbac-permissions);
 * until then every route that needs a role check must stay behind `denyAll`.
 */
export const requireRoles = (allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const userRoles = req.user.roles ?? [];
    if (!userRoles.some((role) => allowedRoles.includes(role))) {
      return errorResponse(res, 403, 'errors.forbidden');
    }
    return next();
  };
};

/**
 * Permission gate — INTENTIONAL STUB (constitution VII deviation, justified in
 * specs/001-foundation-hardening/plan.md). It only asserts authentication;
 * the spec §20 matrix is enforced by feature 002. Signature is final so call
 * sites do not change when the real implementation lands.
 */
export const requirePermission = (_resource: string, _action: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    return next();
  };
};
