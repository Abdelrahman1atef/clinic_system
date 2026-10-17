import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import redis from '../../config/redis';
import { storeChallenge, findChallenge, deleteChallenge } from '../../shared/challenge';

/**
 * 028 (research R5, MVP v1.23 §6 rule 22): the clinic staff second factor — the sealed authenticator secret, the hashed
 * recovery codes and the replay marker on `users`, plus the secret held between *set up* and *confirm*. Every call runs
 * inside the user's organisation (the request's, or `runAsOrganization` during sign-in).
 */

const FACTOR_SELECT = {
  id: true,
  email: true,
  first_name: true,
  last_name: true,
  organization_id: true,
  branch_id: true,
  totp_secret: true,
  totp_last_step: true,
  recovery_codes: true,
  mfa_enrolled_at: true,
  organization: { select: { locale: true, mfa_required_for_all: true } },
} satisfies Prisma.UserSelect;

export type FactorUser = Prisma.UserGetPayload<{ select: typeof FACTOR_SELECT }>;

export const findFactorUser = (id: string) => prisma.user.findUnique({ where: { id }, select: FACTOR_SELECT });

/** Same, but only inside this organisation (the Users Write reset must not reach another clinic's user). */
export const findFactorUserIn = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: FACTOR_SELECT });

/** Marks a code's time step as used; false when that step (or a later one) was already accepted. */
export const claimStep = async (id: string, step: number): Promise<boolean> =>
  (
    await prisma.user.updateMany({
      where: { id, OR: [{ totp_last_step: null }, { totp_last_step: { lt: BigInt(step) } }] },
      data: { totp_last_step: BigInt(step) },
    })
  ).count === 1;

/** Replaces the recovery-code set only if it is still the one the caller read (compare-and-swap on the JSON). */
export const swapRecoveryCodes = async (id: string, previous: Prisma.InputJsonValue, next: Prisma.InputJsonValue): Promise<boolean> =>
  (await prisma.user.updateMany({ where: { id, recovery_codes: { equals: previous } }, data: { recovery_codes: next } })).count === 1;

export const enrol = (id: string, sealed: Prisma.InputJsonValue, step: number, recovery: Prisma.InputJsonValue) =>
  prisma.user.update({
    where: { id },
    data: { totp_secret: sealed, totp_last_step: BigInt(step), recovery_codes: recovery, mfa_enrolled_at: new Date() },
    select: { id: true },
  });

export const setRecoveryCodes = (id: string, recovery: Prisma.InputJsonValue) =>
  prisma.user.update({ where: { id }, data: { recovery_codes: recovery }, select: { id: true } });

/** Clears the authenticator (secret, replay marker, recovery codes) so the next sign-in sets a new one up. */
export const clear = (id: string) =>
  prisma.user.update({
    where: { id },
    data: { totp_secret: Prisma.DbNull, totp_last_step: null, recovery_codes: Prisma.DbNull, mfa_enrolled_at: null },
    select: { id: true },
  });

// ---- the secret held between *set up* and *confirm* ----------------------------------------------------------------

const PENDING_NAMESPACE = 'clinic-factor';
const PENDING_TTL_SECONDS = 10 * 60;

export const savePending = (userId: string, secret: string) => storeChallenge(PENDING_NAMESPACE, userId, { pending_secret: secret }, PENDING_TTL_SECONDS);

export const findPending = async (userId: string): Promise<string | null> =>
  (await findChallenge<{ pending_secret: string }>(PENDING_NAMESPACE, userId))?.pending_secret ?? null;

export const deletePending = (userId: string) => deleteChallenge(PENDING_NAMESPACE, userId);

// ---- the "wrong code" e-mail is throttled: one per 15 minutes per user ---------------------------------------------

const FAILED_MAIL_SECONDS = 15 * 60;

/** True for the first caller in the window — that caller sends the e-mail. */
export const claimFailureMail = async (userId: string): Promise<boolean> =>
  (await redis.set(`mfa:failed-mail:${userId}`, '1', 'EX', FAILED_MAIL_SECONDS, 'NX')) === 'OK';
