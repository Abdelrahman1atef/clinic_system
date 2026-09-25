import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';
import { errorResponse } from '../utils/response';
import * as permissionService from '../modules/permission/permission.service';
import type { PermissionScope } from '../modules/permission/permission.constants';

/** What the gate resolved for this request — controllers read `scope` to narrow queries (own/summary/financial). */
export interface ResolvedPermission {
  resource: string;
  action: string;
  scope: PermissionScope;
}

export interface PermissionRequest extends AuthRequest {
  permission?: ResolvedPermission;
}

/** Role gate by slug (spec §6). Prefer `requirePermission`; this exists for role-only rules such as "owners only". */
export const requireRoles = (allowedRoles: string[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const userRoles = await permissionService.rolesOfUser(req.user.id);
    if (!userRoles.some((role) => allowedRoles.includes(role))) {
      return errorResponse(res, 403, 'errors.forbidden');
    }
    return next();
  };
};

/**
 * Permission gate (spec §20). Grants are resolved from the database on every request so role and
 * grant changes — and deactivation — apply immediately (research R1/R2):
 *  - 401 `errors.account_inactive` when the token's user is gone or not active,
 *  - 403 `errors.forbidden` when none of the user's roles grants `resource:action`,
 *  - otherwise `req.permission` carries the most permissive scope held.
 */
export const requirePermission = (resource: string, action: string) => {
  return async (req: PermissionRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const permissions = await permissionService.effectivePermissions(req.user.id);
    if (!permissions) {
      return errorResponse(res, 401, 'errors.account_inactive');
    }
    const grant = permissions.find((p) => p.resource === resource && p.action === action);
    if (!grant) {
      return errorResponse(res, 403, 'errors.forbidden');
    }
    req.permission = { resource, action, scope: grant.scope };
    return next();
  };
};

/**
 * Multi-grant gate (research R7, 012-documents): checks several `resource:action` pairs with one
 * `effectivePermissions` lookup. All pairs must be held; `req.permission` carries the first pair's
 * resolved grant. Same 401/403 semantics as `requirePermission`.
 */
export const requirePermissions = (...pairs: [resource: string, action: string][]) => {
  return async (req: PermissionRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const permissions = await permissionService.effectivePermissions(req.user.id);
    if (!permissions) {
      return errorResponse(res, 401, 'errors.account_inactive');
    }
    let first: ResolvedPermission | undefined;
    for (const [resource, action] of pairs) {
      const grant = permissions.find((p) => p.resource === resource && p.action === action);
      if (!grant) {
        return errorResponse(res, 403, 'errors.forbidden');
      }
      if (!first) {
        first = { resource, action, scope: grant.scope };
      }
    }
    req.permission = first;
    return next();
  };
};

/** Narrow helper for controllers: the permission the gate resolved (routes always run `requirePermission` first). */
export const resolvedPermission = (req: PermissionRequest): ResolvedPermission | undefined => req.permission;
