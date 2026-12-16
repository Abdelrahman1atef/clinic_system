import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';
import { errorResponse } from '../utils/response';
import * as permissionService from '../modules/permission/permission.service';
import { SCOPE_RANK } from '../modules/permission/permission.constants';
import type { PermissionScope } from '../modules/permission/permission.constants';

/** What the gate resolved for this request — controllers read `scope` to narrow queries (own/summary/financial). */
export interface ResolvedPermission {
  resource: string;
  action: string;
  scope: PermissionScope;
}

export interface PermissionRequest extends AuthRequest {
  permission?: ResolvedPermission;
  /** Every grant `requireAnyPermission` matched (017) — services read it for per-kind rules. */
  permissions?: ResolvedPermission[];
}

/**
 * F1 (audit C2-17): every gate below carries this marker, so the route walk (tests/architecture/route-guards.test.ts) can prove that each
 * authenticated route passes through a permission or role check - or is a documented self-service route. It changes nothing at run time.
 */
export const ACCESS_GUARD = Symbol.for('clinic.access-guard');
/**
 * G13: what a gate asks for, readable without running it - the OpenAPI document (scripts/openapi.ts) lists it per route as `x-required-permissions`.
 * `all` = every pair is needed, `any` = one of them is enough, `roles` = one of these role slugs. Metadata only: nothing at run time reads it.
 */
export const ACCESS_RULE = Symbol.for('clinic.access-rule');
export type AccessRule = { all: [string, string][] } | { any: [string, string][] } | { roles: string[] };
const marked = <T extends object>(gate: T, rule?: AccessRule): T => Object.assign(gate, { [ACCESS_GUARD]: true, ...(rule ? { [ACCESS_RULE]: rule } : {}) });

/** Role gate by slug (spec §6). Prefer `requirePermission`; this exists for role-only rules such as "owners only". */
export const requireRoles = (allowedRoles: string[]) => {
  return marked(async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const userRoles = await permissionService.rolesOfUser(req.user.id);
    if (!userRoles.some((role) => allowedRoles.includes(role))) {
      return errorResponse(res, 403, 'errors.forbidden');
    }
    return next();
  }, { roles: [...allowedRoles] });
};

/**
 * 028: 403 `module_not_entitled` when the role grants a pair that the plan removed, else `forbidden`.
 *
 * #115: the sentence names the condition that is actually missing. A clinic reading "not included in your clinic plan" about a
 * module its plan does list has nowhere to go; a missing specialty is fixed by the operator assigning it, a missing plan by an
 * upgrade. The `code` stays `module_not_entitled` for every case (callers switch on it) and `cause` carries the distinction.
 */
const REFUSAL: Record<NonNullable<permissionService.WithheldReason>, { message: string; cause: string }> = {
  plan: { message: 'errors.module_not_in_plan', cause: 'plan' },
  specialty: { message: 'errors.module_not_in_specialty', cause: 'specialty' },
  override: { message: 'errors.module_switched_off', cause: 'override' },
  flag: { message: 'errors.module_switched_off', cause: 'flag' },
};

const refusal = async (res: Response, userId: string, pairs: [string, string][]) => {
  for (const [resource, action] of pairs) {
    const reason = await permissionService.withheldReason(userId, resource, action);
    if (reason) {
      const { message, cause } = REFUSAL[reason];
      return errorResponse(res, 403, message, { code: 'module_not_entitled', cause });
    }
  }
  return errorResponse(res, 403, 'errors.forbidden');
};

/**
 * Permission gate (spec §20). Grants are resolved from the database on every request so role and
 * grant changes — and deactivation — apply immediately (research R1/R2):
 *  - 401 `errors.account_inactive` when the token's user is gone or not active,
 *  - 403 `errors.forbidden` when none of the user's roles grants `resource:action`,
 *  - otherwise `req.permission` carries the most permissive scope held.
 */
export const requirePermission = (resource: string, action: string, options: { allowWhenModuleOff?: boolean } = {}) => {
  return marked(async (req: PermissionRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const permissions = await permissionService.effectivePermissions(req.user.id, { ignoreEntitlements: options.allowWhenModuleOff });
    if (!permissions) {
      return errorResponse(res, 401, 'errors.account_inactive');
    }
    const grant = permissions.find((p) => p.resource === resource && p.action === action);
    if (!grant) {
      return refusal(res, req.user.id, [[resource, action]]);
    }
    req.permission = { resource, action, scope: grant.scope };
    return next();
  }, { all: [[resource, action]] });
};

/**
 * Multi-grant gate (research R7, 012-documents): checks several `resource:action` pairs with one
 * `effectivePermissions` lookup. All pairs must be held; `req.permission` carries the first pair's
 * resolved grant. Same 401/403 semantics as `requirePermission`.
 */
export const requirePermissions = (...pairs: [resource: string, action: string][]) => {
  return marked(async (req: PermissionRequest, res: Response, next: NextFunction) => {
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
        return refusal(res, req.user.id, [[resource, action]]);
      }
      if (!first) {
        first = { resource, action, scope: grant.scope };
      }
    }
    req.permission = first;
    return next();
  }, { all: pairs.map(([resource, action]) => [resource, action] as [string, string]) });
};

/**
 * Any-of gate (research R3, 017-clinical-findings): passes when the caller holds at least one of the pairs.
 * `req.permission` is the most permissive matched grant and `req.permissions` lists all matched grants, so a
 * service can apply a per-kind rule on top. Same 401/403 semantics as `requirePermission`.
 */
export const requireAnyPermission = (...pairs: [resource: string, action: string][]) => anyPermission({}, pairs);

/** `requireAnyPermission` for the one route that stays open when its module is off (028: the single-patient export). */
export const requireAnyPermissionAllowWhenModuleOff = (...pairs: [resource: string, action: string][]) =>
  anyPermission({ allowWhenModuleOff: true }, pairs);

const anyPermission = (options: { allowWhenModuleOff?: boolean }, pairs: [resource: string, action: string][]) => {
  return marked(async (req: PermissionRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    const held = await permissionService.effectivePermissions(req.user.id, { ignoreEntitlements: options.allowWhenModuleOff });
    if (!held) {
      return errorResponse(res, 401, 'errors.account_inactive');
    }
    const matched: ResolvedPermission[] = [];
    for (const [resource, action] of pairs) {
      const grant = held.find((p) => p.resource === resource && p.action === action);
      if (grant) {
        matched.push({ resource, action, scope: grant.scope });
      }
    }
    if (matched.length === 0) {
      return refusal(res, req.user.id, pairs);
    }
    req.permissions = matched;
    req.permission = matched.reduce((best, m) => (SCOPE_RANK[m.scope] > SCOPE_RANK[best.scope] ? m : best));
    return next();
  }, { any: pairs.map(([resource, action]) => [resource, action] as [string, string]) });
};

/** Narrow helper for controllers: the permission the gate resolved (routes always run `requirePermission` first). */
export const resolvedPermission = (req: PermissionRequest): ResolvedPermission | undefined => req.permission;

/** Shared clinic reference content is readable by every authenticated clinic member. Writes retain their resource gates. */
export const readClinicContent = marked((req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user) return errorResponse(res, 401, 'errors.unauthorized');
  return next();
});
