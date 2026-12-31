import { SYSTEM_ROLE_SLUGS } from '../../config/permissions';
import { notFound } from '../../shared/errors';
import * as authService from '../auth/auth.service';
import type { SessionContext } from '../auth/auth.service';
import * as auditService from '../audit/audit.service';
import * as platformAuthService from '../platform-auth/platform-auth.service';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as platformAdminRepository from '../platform-admin/platform-admin.repository';
import * as devRepository from './dev.repository';

/**
 * Development-only quick sign-in (mounted solely when dev.constants `isQuickLoginEnabled` holds). The sign-in itself
 * is `auth.service.completeLogin` — the very step `POST /auth/login` runs after the password check — so the session,
 * the stored refresh token, `last_login_at` and the payload are those of a typed sign-in.
 */

export interface QuickLoginUser {
  id: string;
  /** 064: the sign-in name, and the e-mail when the clinic holds one. */
  username?: string | null;
  email: string | null;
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
      (a.email ?? a.username ?? '').localeCompare(b.email ?? b.username ?? '')
  );
};

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Signs `userId` in without a password; records the same `login` audit entry `POST /auth/login` gets. */
/** Development only (owner request 2026-10-24): *Skip for now* on the factor set-up step. */
export const skipFactorSetup = (challengeToken: string, ctx: SessionContext, meta: RequestMeta) => authService.skipFactorSetupInDevelopment(challengeToken, ctx, meta);

export const quickLogin = async (userId: string, ctx: SessionContext, meta: RequestMeta) => {
  const user = await devRepository.findUserById(userId);
  if (!user) throw notFound('errors.user_not_found');
  const session = await authService.completeLogin(user, ctx, 'quick_dev');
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

/** The platform owner the console's *Dev sign-in* button would use (null when none exists yet — bootstrap one first). */
export const platformQuickAdmin = async () => {
  const admin = await platformAdminRepository.findFirstActiveOwner();
  return admin ? { name: admin.name, email: admin.email } : null;
};

/** Signs the oldest active platform owner into the console without a password or code; leaves a platform audit entry. */
export const platformQuickLogin = async (ctx: RequestMeta, meta: RequestMeta) => {
  const admin = await platformAdminRepository.findFirstActiveOwner();
  if (!admin) throw notFound('errors.not_found');
  const session = await platformAuthService.quickSession(admin, ctx);
  await platformAuditService.record({
    platform_admin_id: admin.id,
    role: admin.role,
    action: 'auth.dev_quick_login',
    target_type: 'platform_admin',
    target_id: admin.id,
    outcome: 'success',
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return session;
};
