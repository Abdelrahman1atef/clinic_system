import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { bypassDb } from '../../config/db-bypass';

/**
 * 035 (MVP v1.31 §6 rules 28–33, research R3/R13): a person's sign-in — e-mail, password, second factor — lives in
 * `identities`, which the application role cannot read at all; this file (allow-listed in
 * tests/architecture/bypass-usage.test.ts) is the only place, with the auth repository, that touches it.
 */

const SIGN_IN_SELECT = {
  id: true,
  username: true,
  email: true,
  password_hash: true,
  totp_secret: true,
  totp_last_step: true,
  recovery_codes: true,
  mfa_enrolled_at: true,
  must_change_password: true,
  status: true,
  last_login_at: true,
  last_membership_id: true,
  anonymised_at: true,
} satisfies Prisma.IdentitySelect;

export type IdentityRecord = Prisma.IdentityGetPayload<{ select: typeof SIGN_IN_SELECT }>;

/** E-mails are stored lower case (MVP v1.29 §6 rule 26); the unique index is on lower(email). */
export const findByEmail = (email: string) => bypassDb.identity.findFirst({ where: { email: email.trim().toLowerCase() }, select: SIGN_IN_SELECT });

/** 064: the sign-in name is stored lower case too; the unique index is on lower(username) and ignores the NULLs. */
export const findByUsername = (username: string) => bypassDb.identity.findFirst({ where: { username: username.trim().toLowerCase() }, select: SIGN_IN_SELECT });

/**
 * 064 (owner 2026-12-30): a free sign-in name derived from an address, numbered until it is free — the same rule the
 * migration applied to the people who existed before names did, and the one every path that creates a person without
 * naming them uses (the console's first Owner, the CLI, seeds), so nobody is left without a name to sign in with.
 */
export const freeSignInName = async (email: string | null): Promise<string> => {
  const local = (email ?? '').split('@')[0] ?? '';
  const base = local.toLowerCase().replace(/[^a-z0-9._-]/g, '').replace(/^[^a-z0-9]+/, '').slice(0, 30);
  const stem = base.length >= 3 ? base : `user-${randomUUID().slice(0, 8)}`;
  for (let n = 1; n <= 20; n += 1) {
    const candidate = n === 1 ? stem : `${stem}-${n}`;
    if (!(await usernameTaken(candidate))) return candidate;
  }
  // The ladder is exhausted (twenty people already answer to the base): a random tail instead of a refusal, and it has to fit
  // the column it is written to — `user-` plus 35 hex characters is 40, the length of `identities.username`, `users.username`
  // and the route's own cap. A longer one would be refused by the insert and surface as a 500 rather than a name.
  return `user-${randomUUID().replace(/-/g, '').slice(0, 35)}`;
};

/** 064: whether a sign-in name is free anywhere on the platform (a name identifies a person on its own). */
export const usernameTaken = async (username: string, exceptIdentityId?: string): Promise<boolean> =>
  Boolean(await bypassDb.identity.findFirst({ where: { username: username.trim().toLowerCase(), ...(exceptIdentityId ? { id: { not: exceptIdentityId } } : {}) }, select: { id: true } }));

export const findById = (id: string) => bypassDb.identity.findUnique({ where: { id }, select: SIGN_IN_SELECT });

const MEMBERSHIP_SELECT = {
  id: true,
  organization_id: true,
  branch_id: true,
  status: true,
  created_at: true,
  organization: { select: { id: true, name: true, name_ar: true, slug: true, status: true, logo: true } },
  user_roles: { select: { role: { select: { slug: true, name: true } } } },
} satisfies Prisma.UserSelect;

export type MembershipRecord = Prisma.UserGetPayload<{ select: typeof MEMBERSHIP_SELECT }>;

/** Every membership of the person, oldest first (with its clinic and role slugs) — across organisations, hence bypass. */
export const membershipsOf = (identity_id: string) =>
  bypassDb.user.findMany({ where: { identity_id }, orderBy: { created_at: 'asc' }, select: MEMBERSHIP_SELECT });

export const countMemberships = (identity_id: string) => bypassDb.user.count({ where: { identity_id } });

/** SEC-04: the person's memberships other than this one that are not still waiting (`invited`) - the ones that make an account shared. */
export const countOtherLiveMemberships = (identity_id: string, exceptUserId: string) =>
  bypassDb.user.count({ where: { identity_id, id: { not: exceptUserId }, status: { not: 'invited' } } });

/** The second-factor enrolment date of each person (staff lists show "factor on" from the person since 035). */
export const enrolmentOf = async (ids: string[]): Promise<Map<string, Date | null>> =>
  new Map(
    ids.length === 0
      ? []
      : (await bypassDb.identity.findMany({ where: { id: { in: ids } }, select: { id: true, mfa_enrolled_at: true } })).map((i) => [i.id, i.mfa_enrolled_at] as const)
  );

/** The identity behind a membership (the membership row itself may be in any organisation). */
export const identityIdOf = async (userId: string): Promise<string | null> =>
  (await bypassDb.user.findUnique({ where: { id: userId }, select: { identity_id: true } }))?.identity_id ?? null;

/**
 * Episode assignment checks run with the tenant application role, which cannot read `identities` by design. Resolve the
 * one already tenant-scoped membership through this allow-listed repository rather than joining the global identity
 * table from an application transaction.
 */
export const hasActiveIdentity = async (userId: string, organizationId: string): Promise<boolean> => {
  const membership = await bypassDb.user.findFirst({
    where: { id: userId, organization_id: organizationId },
    select: { identity: { select: { status: true } } },
  });
  return membership?.identity.status === 'active';
};

/** A password the person chose — it also ends a first-time password (§6 rule 34). */
export const setPassword = (id: string, password_hash: string) =>
  bypassDb.identity.update({ where: { id }, data: { password_hash, must_change_password: false }, select: { id: true } });

/** §6 rule 34 (v1.39): the operator console gave this person a first-time password — no session until they choose their own. */
export const requirePasswordChange = (id: string) => bypassDb.identity.update({ where: { id }, data: { must_change_password: true }, select: { id: true } });

export const touchLogin = (id: string, membershipId: string) =>
  bypassDb.identity.update({ where: { id }, data: { last_login_at: new Date(), last_membership_id: membershipId }, select: { id: true } });

export const setLastMembership = (id: string, membershipId: string) =>
  bypassDb.identity.update({ where: { id }, data: { last_membership_id: membershipId }, select: { id: true } });

/** §6 rule 33: the sign-in e-mail and every membership's copy, together. */
export const changeEmail = (id: string, email: string) =>
  bypassDb.$transaction(async (tx) => {
    await tx.identity.update({ where: { id }, data: { email } });
    await tx.user.updateMany({ where: { identity_id: id }, data: { email } });
  });

// ---- the second factor (028 rule 22, on the person since 035) -------------------------------------------------------

/** Marks a code's time step as used; false when that step (or a later one) was already accepted. */
export const claimStep = async (id: string, step: number): Promise<boolean> =>
  (
    await bypassDb.identity.updateMany({
      where: { id, OR: [{ totp_last_step: null }, { totp_last_step: { lt: BigInt(step) } }] },
      data: { totp_last_step: BigInt(step) },
    })
  ).count === 1;

/** Replaces the recovery-code set only if it is still the one the caller read (compare-and-swap on the JSON). */
export const swapRecoveryCodes = async (id: string, previous: Prisma.InputJsonValue, next: Prisma.InputJsonValue): Promise<boolean> =>
  (await bypassDb.identity.updateMany({ where: { id, recovery_codes: { equals: previous } }, data: { recovery_codes: next } })).count === 1;

export const enrol = (id: string, sealed: Prisma.InputJsonValue, step: number, recovery: Prisma.InputJsonValue) =>
  bypassDb.identity.update({
    where: { id },
    data: { totp_secret: sealed, totp_last_step: BigInt(step), recovery_codes: recovery, mfa_enrolled_at: new Date() },
    select: { id: true },
  });

export const setRecoveryCodes = (id: string, recovery: Prisma.InputJsonValue) =>
  bypassDb.identity.update({ where: { id }, data: { recovery_codes: recovery }, select: { id: true } });

export const clearFactor = (id: string) =>
  bypassDb.identity.update({
    where: { id },
    data: { totp_secret: Prisma.DbNull, totp_last_step: null, recovery_codes: Prisma.DbNull, mfa_enrolled_at: null },
    select: { id: true },
  });

// ---- 034 deletion ---------------------------------------------------------------------------------------------------

/** §25 L9 / §6 rule 33: the person is anonymised once no membership is left for them (their last clinic was deleted). */
export const anonymise = (id: string) =>
  bypassDb.identity.update({
    where: { id },
    data: {
      email: `deleted+${id}@deleted.invalid`,
      password_hash: null,
      totp_secret: Prisma.DbNull,
      totp_last_step: null,
      recovery_codes: Prisma.DbNull,
      mfa_enrolled_at: null,
      status: 'inactive',
      anonymised_at: new Date(),
    },
    select: { id: true },
  });

/** Memberships of the person outside these anonymised rows (a deleted clinic's staff are anonymised in place). */
export const countLiveMemberships = (identity_id: string) =>
  bypassDb.user.count({ where: { identity_id, NOT: { email: { endsWith: '@deleted.invalid' } } } });

// ---- master-key rotation (027 P3, audit A11a-5) ---------------------------------------------------------------------

export const findAllSealedFactors = () =>
  bypassDb.identity.findMany({ where: { totp_secret: { not: Prisma.DbNull } }, select: { id: true, totp_secret: true } });

export const saveSealedFactor = (id: string, totp_secret: Prisma.InputJsonValue) =>
  bypassDb.identity.update({ where: { id }, data: { totp_secret }, select: { id: true } });
