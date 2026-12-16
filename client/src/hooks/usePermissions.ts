import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';

export const SYSTEM_ROLE_SLUGS = ['owner', 'admin', 'doctor', 'assistant', 'receptionist', 'accountant'] as const;

/** §20 qualifiers: full scope, (a) own records, (b) summary only, (c) financial only. */
export type PermissionScope = 'all' | 'own' | 'summary' | 'financial';

/** "Owner or Admin" — the approver rule shared by appointments (override), treatment plans (change
 * control) and documents (archive anyone's upload); mirrors the server's `permissionService.isApprover`. */
export const APPROVER_ROLES: readonly string[] = ['owner', 'admin'];
export const isApproverRoles = (roles: readonly string[] | undefined) => !!roles?.some((r) => APPROVER_ROLES.includes(r));

/** Humanises a custom-role slug ("lab_tech" → "lab tech"); system roles are translated. */
export const roleDisplayName = (slug: string, t: (key: string) => string) =>
  (SYSTEM_ROLE_SLUGS as readonly string[]).includes(slug) ? t(`roles.system.${slug}`) : slug.replace(/_/g, ' ');

/** System role descriptions are seeded English-only in the DB; translate them client-side.
 * Custom roles keep whatever description the creator gave them. */
export const roleDescription = (slug: string, serverDescription: string | null | undefined, t: (key: string) => string) =>
  (SYSTEM_ROLE_SLUGS as readonly string[]).includes(slug) ? t(`roles.system_description.${slug}`) : (serverDescription ?? undefined);

/**
 * Client-side view of the signed-in user's grants (fed by the login payload). Purely cosmetic —
 * the API enforces the matrix on every request (spec §20).
 */
export const usePermissions = () => {
  const { user } = useAuth();
  const { t } = useTranslation();
  const permissions = useMemo(() => new Set(user?.permissions ?? []), [user?.permissions]);
  const roles = user?.roles ?? [];

  const can = useCallback((resource: string, action: string) => permissions.has(`${resource}:${action}`), [permissions]);
  const withheld = useMemo(() => new Set(user?.withheld_permissions ?? []), [user?.withheld_permissions]);
  /**
   * #47: the role grants this pair and the clinic's plan removes it. `can` is false for it, so the screen shows the control
   * disabled with the reason instead of leaving a hole where the control belongs.
   */
  const withheldByPlan = useCallback((resource: string, action: string) => withheld.has(`${resource}:${action}`), [withheld]);
  const canAny = useCallback((pairs: string[]) => pairs.some((p) => permissions.has(p)), [permissions]);
  const roleLabel = roles.map((slug) => roleDisplayName(slug, t)).join(', ');
  const isApprover = isApproverRoles(roles);
  const isProvider = !!user?.is_provider;
  const scopes = user?.scopes;
  /** 013 R6: the grant is held with full scope (not own-records / summary) — e.g. *Reopen* a visit. */
  const canFully = useCallback(
    (resource: string, action: string) => {
      const key = `${resource}:${action}`;
      if (!permissions.has(key)) return false;
      return scopes ? scopes[key] === 'all' : isApprover;
    },
    [permissions, scopes, isApprover],
  );
  /** 023: any of these `resource:action` grants held with full scope (a route or nav item marked `fullScope`). */
  const canFullyAny = useCallback(
    (pairs: string[]) =>
      pairs.some((pair) => {
        const at = pair.indexOf(':');
        return at > 0 && canFully(pair.slice(0, at), pair.slice(at + 1));
      }),
    [canFully],
  );

  /**
   * 025 (research R5): the scope a grant is held with — `all`, `own` (a), `summary` (b) or `financial` (c) — or `null`
   * without it. A login payload without scopes (older sessions) reads as `all`, as the API decides anyway.
   */
  const scopeOf = useCallback(
    (resource: string, action: string): PermissionScope | null => {
      const key = `${resource}:${action}`;
      if (!permissions.has(key)) return null;
      const scope = scopes?.[key];
      return scope === 'own' || scope === 'summary' || scope === 'financial' ? scope : 'all';
    },
    [permissions, scopes],
  );

  return { can, canAny, canFully, canFullyAny, scopeOf, roles, roleLabel, isApprover, isProvider, withheldByPlan };
};
