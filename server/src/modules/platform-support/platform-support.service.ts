import i18next from 'i18next';
import { notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as authService from '../auth/auth.service';
import * as mfaService from '../mfa/mfa.service';
import * as repo from './platform-support.repository';

type Member = NonNullable<Awaited<ReturnType<typeof repo.findStaffMember>>>;

const present = async (u: Member) => ({
  id: u.id,
  name: `${u.first_name} ${u.last_name}`,
  email: u.email,
  status: u.status,
  roles: u.user_roles.map((r) => r.role.slug),
  last_login_at: u.last_login_at,
  locked: (await authService.lockRemainingSeconds(u.id)) > 0,
  organization: { id: u.organization.id, name: u.organization.name, name_ar: u.organization.name_ar, status: u.organization.status },
});

/** `GET /staff?q=`: find a person to help — metadata only (MVP v1.22 §25 P28). */
export const search = async (q: string) => ({ items: await Promise.all((await repo.searchStaff(q)).map(present)) });

export type SupportAction = 'reset-link' | 'unlock' | 'revoke-sessions';

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

/**
 * One support action on a clinic user. A reset link goes to the user's own e-mail (no password is ever seen or set); unlock
 * clears the sign-in lock; revoke ends every session. Each leaves an entry in the CLINIC's audit log naming the
 * administrator (`impersonator_id`) — the platform audit entry is written by the route's middleware.
 */
export const act = async (userId: string, action: SupportAction, adminId: string, reason: string, meta: Meta) => {
  const user = await repo.findStaffMember(userId);
  if (!user) throw notFound('errors.not_found');
  if (action === 'reset-link') {
    const t = i18next.getFixedT(user.organization.locale === 'en' ? 'en' : 'ar') as unknown as (key: string, options?: Record<string, unknown>) => string;
    await authService.sendResetLink(user, t);
  } else if (action === 'unlock') {
    await authService.unlock(user.id);
  } else {
    await authService.revokeUser(user.id);
  }
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: null,
    impersonator_id: adminId,
    action: 'update',
    entity_type: 'user',
    entity_id: user.id,
    description: `support.${action.replace('-', '_')}`,
    changes: { support_action: { before: null, after: `${action}: ${reason}`.slice(0, 300) } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { user: await present((await repo.findStaffMember(userId)) as Member), organization_id: user.organization_id };
};

/**
 * 028 (FR-035): support or an owner clears a clinic user's second factor after the runbook's identity check. The user is told by
 * e-mail; the clinic's audit log names the administrator (`impersonator_id`) and carries the reason.
 */
export const resetFactor = (organizationId: string, userId: string, adminId: string, reason: string, meta: Meta) =>
  mfaService.reset(userId, organizationId, { id: null, impersonator_id: adminId, reason }, meta);
