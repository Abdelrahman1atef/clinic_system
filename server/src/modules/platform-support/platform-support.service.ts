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
  // 035 (§6 rule 31): the lock-out is the person's.
  locked: (await authService.lockRemainingSeconds(u.identity_id)) > 0,
  organization: { id: u.organization.id, name: u.organization.name, name_ar: u.organization.name_ar, status: u.organization.status },
});

/**
 * `GET /staff?q=`: find a person to help — metadata only (MVP v1.22 §25 P28). 035 (§6 rule 28): `items` stays one row
 * per membership (the per-clinic actions); `people` groups them by person, with the person's second factor.
 */
export const search = async (q: string) => {
  const rows = await repo.searchStaff(q);
  const items = await Promise.all(rows.map(present));
  const people = new Map<string, { identity: { id: string; email: string | null; factor: boolean; locked: boolean }; memberships: typeof items }>();
  rows.forEach((row, index) => {
    const person = people.get(row.identity_id) ?? {
      identity: { id: row.identity.id, email: row.identity.email, factor: row.identity.mfa_enrolled_at !== null, locked: items[index].locked },
      memberships: [],
    };
    person.memberships.push(items[index]);
    people.set(row.identity_id, person);
  });
  return { items, people: [...people.values()] };
};

/**
 * 035 (§6 rule 31, contracts/console-identity.md): the platform owner clears a person's shared second factor after the
 * identity check — every session of every membership ends; each clinic of the person records it.
 */
export const resetIdentityFactor = async (identityId: string, adminId: string, reason: string, meta: Meta) => {
  const members = await repo.findIdentityMembers(identityId);
  if (members.length === 0) throw notFound('errors.not_found');
  await mfaService.resetShared(members.map((m) => ({ userId: m.id, organizationId: m.organization_id })), { impersonator_id: adminId, reason }, meta);
  await authService.revokeIdentity(identityId);
  return { identity_id: identityId, organization_ids: [...new Set(members.map((m) => m.organization_id))] };
};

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
