import { SYSTEM_ROLE_SLUGS } from '../../config/permissions';
import { notFound } from '../../shared/errors';
import * as authService from '../auth/auth.service';
import type { SessionContext } from '../auth/auth.service';
import * as auditService from '../audit/audit.service';
import * as devRepository from './dev.repository';

/**
 * Development-only quick sign-in (mounted solely when dev.constants `isQuickLoginEnabled` holds). The sign-in itself
 * is `auth.service.completeLogin` — the very step `POST /auth/login` runs after the password check — so the session,
 * the stored refresh token, `last_login_at` and the payload are those of a typed sign-in.
 */

export interface QuickLoginUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  /** Role slugs, system roles first in the §6 order (owner … accountant), then custom roles by slug. */
  roles: string[];
  organization: { id: string; name: string; name_ar: string | null };
  branch: { id: string; name: string; name_ar: string | null };
}

const SYSTEM_RANK = new Map<string, number>(SYSTEM_ROLE_SLUGS.map((slug, i) => [slug, i]));
const rankOf = (slug: string | undefined) => (slug === undefined ? SYSTEM_RANK.size + 1 : SYSTEM_RANK.get(slug) ?? SYSTEM_RANK.size);

const byRole = (a: string, b: string) => rankOf(a) - rankOf(b) || a.localeCompare(b);

/** Active users ordered by organisation, then (first) role, then name. */
export const listQuickLoginUsers = async (): Promise<QuickLoginUser[]> => {
  const rows = await devRepository.findActiveUsers();
  const users = rows.map(({ user_roles, ...user }) => ({ ...user, roles: user_roles.map((ur) => ur.role.slug).sort(byRole) }));
  return users.sort(
    (a, b) =>
      a.organization.name.localeCompare(b.organization.name) ||
      a.organization.id.localeCompare(b.organization.id) ||
      rankOf(a.roles[0]) - rankOf(b.roles[0]) ||
      (a.roles[0] ?? '').localeCompare(b.roles[0] ?? '') ||
      a.first_name.localeCompare(b.first_name) ||
      a.last_name.localeCompare(b.last_name) ||
      a.email.localeCompare(b.email)
  );
};

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Signs `userId` in without a password; records the same `login` audit entry `POST /auth/login` gets. */
export const quickLogin = async (userId: string, ctx: SessionContext, meta: RequestMeta) => {
  const user = await devRepository.findUserById(userId);
  if (!user) throw notFound('errors.user_not_found');
  const session = await authService.completeLogin(user, ctx);
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'login',
    entity_type: 'user',
    entity_id: user.id,
    description: `${auditService.describe('login', 'user', user.id)} via development quick login`,
    changes: null,
    ...meta,
  });
  return session;
};
