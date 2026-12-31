import type { Prisma } from '@prisma/client';
import * as repo from './identity.repository';
import type { IdentityRecord, MembershipRecord } from './identity.repository';

/**
 * 035 (MVP v1.31 §6 rules 28–33): one person, several clinics. This module answers questions about the person — who
 * they are by e-mail, which memberships they hold and which of them may open, which one a sign-in opens — and owns the
 * person's password and second factor. Sessions stay per membership (the auth module).
 */

export type { IdentityRecord, MembershipRecord };

export const findByEmail = (email: string) => repo.findByEmail(email);
export const findByUsername = (username: string) => repo.findByUsername(username);
export const usernameTaken = (username: string, exceptIdentityId?: string) => repo.usernameTaken(username, exceptIdentityId);
/** 064: a free name derived from an address, for the paths that create a person without naming them. */
export const freeSignInName = (email: string | null) => repo.freeSignInName(email);

/**
 * 064 (owner 2026-12-30): the one identifier a sign-in carries — the person's sign-in name, or their e-mail. A name never
 * contains `@` (the validator allows letters, digits, dot, dash and underscore), so the two cannot be confused, and every
 * person who existed before names did still signs in with their address.
 */
export const findByIdentifier = async (identifier: string): Promise<IdentityRecord | null> => {
  const value = identifier.trim();
  if (!value) return null;
  const byName = value.includes('@') ? null : await repo.findByUsername(value);
  return byName ?? repo.findByEmail(value);
};
export const findById = (id: string) => repo.findById(id);
export const membershipsOf = (identityId: string) => repo.membershipsOf(identityId);
export const identityIdOf = (userId: string) => repo.identityIdOf(userId);

const rolesOf = (m: MembershipRecord): string[] => m.user_roles.map((r) => r.role.slug);

/**
 * §6 rule 29: a membership may open when it is active and its clinic lets this person in — never a deleted clinic, a
 * cancelled one only for its Owners (§25 P11); a suspended clinic opens read-only.
 */
export const isOpenable = (m: MembershipRecord): boolean => {
  if (m.status !== 'active') return false;
  if (m.organization.status === 'deleted') return false;
  if (m.organization.status === 'cancelled') return rolesOf(m).includes('owner');
  return true;
};

/** What the chooser and the account menu show for a membership (no secret, no other clinic's data). */
export const choiceOf = (m: MembershipRecord) => ({
  user_id: m.id,
  organization: { id: m.organization.id, name: m.organization.name, name_ar: m.organization.name_ar, slug: m.organization.slug, has_logo: Boolean(m.organization.logo), status: m.organization.status },
  roles: rolesOf(m),
});

export type MembershipChoice = ReturnType<typeof choiceOf>;

export type MembershipPick =
  | { kind: 'open'; userId: string }
  | { kind: 'choose'; options: MembershipChoice[] };

/**
 * §6 rule 29, research R5: which membership a proven sign-in opens — the only one (whatever its state, so its own refusal
 * is what the person sees), else the clinic whose address is in use, else the only openable one, else the last used,
 * else the person chooses. With nothing openable the oldest membership answers (its refusal names the reason).
 */
export const pickMembership = (identity: Pick<IdentityRecord, 'last_membership_id'>, memberships: MembershipRecord[], hostOrganizationId: string | null): MembershipPick => {
  if (memberships.length === 0) throw new Error('An identity without memberships cannot sign in');
  if (memberships.length === 1) return { kind: 'open', userId: memberships[0].id };
  const openable = memberships.filter(isOpenable);
  if (openable.length === 0) {
    const last = memberships.find((m) => m.id === identity.last_membership_id);
    return { kind: 'open', userId: (last ?? memberships[0]).id };
  }
  const host = hostOrganizationId ? openable.find((m) => m.organization_id === hostOrganizationId) : undefined;
  if (host) return { kind: 'open', userId: host.id };
  if (openable.length === 1) return { kind: 'open', userId: openable[0].id };
  const last = openable.find((m) => m.id === identity.last_membership_id);
  if (last) return { kind: 'open', userId: last.id };
  return { kind: 'choose', options: openable.map(choiceOf) };
};

/** The person's openable memberships for the account menu (§6 rule 30), `current` marked. */
export const openableChoices = async (identityId: string, currentUserId: string) =>
  (await repo.membershipsOf(identityId)).filter(isOpenable).map((m) => ({ ...choiceOf(m), current: m.id === currentUserId }));

/** Whether the person belongs to another clinic as well — then no single clinic may change their sign-in (rules 31, 33). */
/**
 * SEC-04: a membership still `invited` does not make an account shared - the person's real clinic keeps its factor, e-mail and
 * password resets while an invitation from another clinic waits (and an invitation counts only once it was accepted).
 */
export const hasOtherMembership = async (identityId: string, exceptUserId: string): Promise<boolean> => (await repo.countOtherLiveMemberships(identityId, exceptUserId)) > 0;

export const setPassword = (identityId: string, passwordHash: string) => repo.setPassword(identityId, passwordHash);
export const requirePasswordChange = (identityId: string) => repo.requirePasswordChange(identityId);
export const touchLogin = (identityId: string, membershipId: string) => repo.touchLogin(identityId, membershipId);
export const setLastMembership = (identityId: string, membershipId: string) => repo.setLastMembership(identityId, membershipId);
export const changeEmail = (identityId: string, email: string) => repo.changeEmail(identityId, email.trim().toLowerCase());

// ---- the second factor ------------------------------------------------------------------------------------------------

export const claimStep = (identityId: string, step: number) => repo.claimStep(identityId, step);
export const swapRecoveryCodes = (identityId: string, previous: Prisma.InputJsonValue, next: Prisma.InputJsonValue) => repo.swapRecoveryCodes(identityId, previous, next);
export const enrol = (identityId: string, sealed: Prisma.InputJsonValue, step: number, recovery: Prisma.InputJsonValue) => repo.enrol(identityId, sealed, step, recovery);
export const setRecoveryCodes = (identityId: string, recovery: Prisma.InputJsonValue) => repo.setRecoveryCodes(identityId, recovery);
export const clearFactor = (identityId: string) => repo.clearFactor(identityId);

// ---- 034 deletion ---------------------------------------------------------------------------------------------------

/** After a clinic's staff were anonymised: a person left with no live membership is anonymised too (§6 rule 33). */
export const anonymiseIfOrphan = async (identityId: string): Promise<boolean> => {
  if ((await repo.countLiveMemberships(identityId)) > 0) return false;
  await repo.anonymise(identityId);
  return true;
};

// ---- master-key rotation ------------------------------------------------------------------------------------------------

export const findAllSealedFactors = () => repo.findAllSealedFactors();
export const saveSealedFactor = (identityId: string, sealed: Prisma.InputJsonValue) => repo.saveSealedFactor(identityId, sealed);
