import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';

export const SYSTEM_ROLE_SLUGS = ['owner', 'admin', 'doctor', 'assistant', 'receptionist', 'accountant'] as const;

/** Humanises a custom-role slug ("lab_tech" → "lab tech"); system roles are translated. */
export const roleDisplayName = (slug: string, t: (key: string) => string) =>
  (SYSTEM_ROLE_SLUGS as readonly string[]).includes(slug) ? t(`roles.system.${slug}`) : slug.replace(/_/g, ' ');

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
  const canAny = useCallback((pairs: string[]) => pairs.some((p) => permissions.has(p)), [permissions]);
  const roleLabel = roles.map((slug) => roleDisplayName(slug, t)).join(', ');

  return { can, canAny, roles, roleLabel };
};
