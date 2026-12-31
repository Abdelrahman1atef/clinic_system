import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { storeChallengeIfAbsent, findChallenge, deleteChallenge } from '../../shared/challenge';
import * as identityRepository from '../identity/identity.repository';
import { AppError } from '../../shared/errors';

/**
 * 028 (research R5, MVP v1.23 §6 rule 22): the clinic staff second factor — the sealed authenticator secret, the hashed
 * recovery codes and the replay marker, plus the secret held between *set up* and *confirm*. The membership is read
 * inside its organisation (the request's, or `runAsOrganization` during sign-in). 035 (§6 rule 31): the factor itself
 * belongs to the person — it is read and written on the identity (one authenticator for every clinic of the person).
 */

const MEMBER_SELECT = {
  id: true,
  identity_id: true,
  /** 064: the sign-in name labels the authenticator entry when the clinic holds no e-mail. */
  username: true,
  email: true,
  first_name: true,
  last_name: true,
  organization_id: true,
  branch_id: true,
  organization: { select: { locale: true, mfa_required_for_all: true } },
} satisfies Prisma.UserSelect;

type Member = Prisma.UserGetPayload<{ select: typeof MEMBER_SELECT }>;

export type FactorUser = Member & {
  totp_secret: Prisma.JsonValue | null;
  totp_last_step: bigint | null;
  recovery_codes: Prisma.JsonValue | null;
  mfa_enrolled_at: Date | null;
};

const withFactor = async (member: Member | null): Promise<FactorUser | null> => {
  if (!member) return null;
  const identity = await identityRepository.findById(member.identity_id);
  return {
    ...member,
    totp_secret: identity?.totp_secret ?? null,
    totp_last_step: identity?.totp_last_step ?? null,
    recovery_codes: identity?.recovery_codes ?? null,
    mfa_enrolled_at: identity?.mfa_enrolled_at ?? null,
  };
};

export const findFactorUser = async (id: string) => withFactor(await prisma.user.findUnique({ where: { id }, select: MEMBER_SELECT }));

/** Same, but only inside this organisation (the Users Write reset must not reach another clinic's user). */
export const findFactorUserIn = async (id: string, organization_id: string) =>
  withFactor(await prisma.user.findFirst({ where: { id, organization_id }, select: MEMBER_SELECT }));

/** Marks a code's time step as used (on the person); false when that step (or a later one) was already accepted. */
export const claimStep = (identityId: string, step: number): Promise<boolean> => identityRepository.claimStep(identityId, step);

/** Replaces the recovery-code set only if it is still the one the caller read (compare-and-swap on the JSON). */
export const swapRecoveryCodes = (identityId: string, previous: Prisma.InputJsonValue, next: Prisma.InputJsonValue): Promise<boolean> =>
  identityRepository.swapRecoveryCodes(identityId, previous, next);

export const enrol = (identityId: string, sealed: Prisma.InputJsonValue, step: number, recovery: Prisma.InputJsonValue) =>
  identityRepository.enrol(identityId, sealed, step, recovery);

export const setRecoveryCodes = (identityId: string, recovery: Prisma.InputJsonValue) => identityRepository.setRecoveryCodes(identityId, recovery);

/** Clears the authenticator (secret, replay marker, recovery codes) so the next sign-in sets a new one up. */
export const clear = (identityId: string) => identityRepository.clearFactor(identityId);

/** 035 (§6 rule 31): how many clinics the person belongs to — a shared factor is not a single clinic's to reset. */
export const otherLiveMemberships = (identityId: string, exceptUserId: string) => identityRepository.countOtherLiveMemberships(identityId, exceptUserId);

// ---- the secret held between *set up* and *confirm* ----------------------------------------------------------------

const PENDING_NAMESPACE = 'clinic-factor';
const PENDING_TTL_SECONDS = 10 * 60;

export const findPending = async (userId: string): Promise<string | null> =>
  (await findChallenge<{ pending_secret: string }>(PENDING_NAMESPACE, userId))?.pending_secret ?? null;

/**
 * The secret held for this user between set up and confirm, minted only when there is none (#98).
 *
 * The read-then-write this replaces let two calls that both saw an empty slot each mint a secret and each write it: the second
 * write stranded the first, so a secret nobody ever saw sat in the slot. A development build runs the set-up screen's effect
 * twice (React StrictMode), which is how the walk met it, but the endpoint has to be safe under any second caller - a retry, a
 * second tab, two clicks. `storeChallengeIfAbsent` decides in one Redis step, and the loser reads back the winner's secret.
 */
/** Where the pending secret is held: the Redis slot in production, a controlled map in the test that pins the claim. */
export type PendingSecretStore = {
  find: (userId: string) => Promise<string | null>;
  /** Stores the secret only when the slot is empty; false when another caller already holds one. */
  claim: (userId: string, secret: string) => Promise<boolean>;
};

const challengePendingStore: PendingSecretStore = {
  find: findPending,
  claim: (userId, secret) => storeChallengeIfAbsent(PENDING_NAMESPACE, userId, { pending_secret: secret }, PENDING_TTL_SECONDS),
};

export const pendingSecretFor = async (userId: string, mint: () => string, store: PendingSecretStore = challengePendingStore): Promise<string> => {
  const held = await store.find(userId);
  if (held) return held;
  const candidate = mint();
  if (await store.claim(userId, candidate)) return candidate;
  // The claim failed, so someone else holds the secret: theirs is the one the screen must show. A slot that is empty now was
  // emptied between the claim and this read (its ten minutes ran out), and minting a second one would be the duplicate again.
  const claimed = await store.find(userId);
  if (!claimed) throw new AppError(503, 'errors.unexpected');
  return claimed;
};

export const deletePending = (userId: string) => deleteChallenge(PENDING_NAMESPACE, userId);

// ---- the "wrong code" e-mail is throttled: one per 15 minutes per user ---------------------------------------------

const FAILED_MAIL_SECONDS = 15 * 60;
/** The namespace the throttle's keys live in; the challenge store's key is `<namespace>:challenge:<sha256>` and never the raw user id. */
const FAILED_MAIL_NAMESPACE = 'mfa-failed-mail';

/** True for the first caller in the window — that caller sends the e-mail. */
export const claimFailureMail = async (userId: string): Promise<boolean> =>
  // #360: this was a raw `redis.set(... 'NX')`, which on a profile with no Redis threw instead of throttling - a wrong code became a 500 rather than a message.
  // The challenge store's `storeIfAbsent` is the same operation with a seam under it, so it throttles on both profiles.
  storeChallengeIfAbsent(FAILED_MAIL_NAMESPACE, userId, { at: Date.now() }, FAILED_MAIL_SECONDS);
