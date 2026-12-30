import i18next from 'i18next';
import type { Prisma } from '@prisma/client';
import { env, capabilitiesOf, type DeploymentCapabilities } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import { open, seal, isSecretBox, type SecretBox } from '../../shared/secret-box';
import * as totp from '../../shared/totp';
import * as recoveryCodes from '../../shared/recovery-codes';
import * as authRepository from '../auth/auth.repository';
import * as auditService from '../audit/audit.service';
import * as permissionService from '../permission/permission.service';
import { isOwnerOnlyGrant } from '../../config/permissions';
import * as repo from './mfa.repository';
import { logEvent } from '../../shared/log/events';
import { runAsOrganization } from '../../shared/request-context';

/**
 * 028 (research R5, MVP v1.23 §6 rule 22, FR-031–FR-035): a second factor for clinic staff — an authenticator code
 * (RFC 6238, each code accepted once) with ten single-use recovery codes. Holding the `owner` or `admin` system role
 * makes it mandatory; an Owner can require it for everyone. The sign-in orchestration (challenge, session) is
 * `auth.service`'s; this module owns the factor itself and never imports the auth service.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;
type User = repo.FactorUser;

export interface RequestMeta {
  ip_address?: string | null;
  user_agent?: string | null;
}

/** The system roles whose holders must have a factor (they hold the grants below by §20; kept as a floor if a grant row were ever missing). */
export const REQUIRED_ROLES = ['owner', 'admin'] as const;

/**
 * C2-11 (spec §6 rule 22, v1.63.18): the factor follows the PRIVILEGE, not the role's name - a custom role that can manage staff or roles, or that holds
 * any Owner-only grant, is as dangerous as the Owner or Admin role. Checked against the effective grants (entitlements ignored: a module switched off
 * must not switch a person's second factor off).
 */
export const FACTOR_REQUIRING_PAIRS: readonly string[] = ['users:write', 'roles:write'];
const holdsFactorRequiringGrant = (grants: Array<{ resource: string; action: string }>): boolean =>
  grants.some((g) => FACTOR_REQUIRING_PAIRS.includes(`${g.resource}:${g.action}`) || isOwnerOnlyGrant(g.resource, g.action));

export const totpAad = (userId: string): string => `user:${userId}:totp`;

export const isEnrolled = (user: Pick<User, 'mfa_enrolled_at' | 'totp_secret'>): boolean => user.mfa_enrolled_at !== null && isSecretBox(user.totp_secret);

const translatorFor = (user: User): Translate =>
  i18next.getFixedT(user.organization.locale === 'en' ? 'en' : 'ar') as unknown as Translate;

/** Whether the factor is mandatory for this user: a privileged grant or system role (unless switched off outside development) or the organisation's setting. */
export const isRequired = async (
  user: { id: string; organization: { mfa_required_for_all: boolean } },
  // The profile's capabilities, read per call rather than from the module's `capabilities` const: a test passes a profile explicitly, and the sign-in
  // path - which cannot pass one - gets the running installation's, computed from the environment it is actually serving. Reading the const here made the
  // local profile untestable over HTTP, and a wire test is the only thing that catches a field dropped between the response and the client.
  able: DeploymentCapabilities = capabilitiesOf(env)
): Promise<boolean> => {
  // The profile decides before anything else. On a local installation there is no second factor, so neither the privileged rule nor the organisation's
  // setting can turn one on - checked first for exactly that reason.
  if (!able.mfa) return false;
  if (user.organization.mfa_required_for_all) return true;
  if (!env.MFA_ENFORCE_PRIVILEGED) return false;
  const roles = await permissionService.rolesOfUser(user.id);
  if (roles.some((slug) => (REQUIRED_ROLES as readonly string[]).includes(slug))) return true;
  return holdsFactorRequiringGrant((await permissionService.effectivePermissions(user.id, { ignoreEntitlements: true })) ?? []);
};

/** `null` = no second step; otherwise the step the sign-in must take next. */
export const challengeKind = async (userId: string, able: DeploymentCapabilities = capabilitiesOf(env)): Promise<'code' | 'factor_setup' | null> => {
  // Before `isEnrolled`, and that order is the point: an account that enrolled a factor on a build that asked for one must not be locked out of the
  // installation that stopped asking. The person who set the clinic up is the person standing at it, and a six-digit prompt with no way past it is a
  // clinic nobody can open.
  if (!able.mfa) return null;
  const user = await repo.findFactorUser(userId);
  if (!user) return null;
  if (isEnrolled(user)) return 'code';
  return (await isRequired(user, able)) ? 'factor_setup' : null;
};

export const statusOf = async (userId: string) => {
  const user = await requireUser(userId);
  return { enrolled: isEnrolled(user), required: await isRequired(user), recovery_codes_left: recoveryCodes.remaining(user.recovery_codes) };
};

const requireUser = async (userId: string): Promise<User> => {
  const user = await repo.findFactorUser(userId);
  if (!user) throw new AppError(401, 'errors.unauthorized');
  return user;
};

// ---- attempts ---------------------------------------------------------------------------------------------------------

/** §6 rule 8: a locked account refuses a second step too (035: the lock is the person's — keyed by identity id). */
export const assertNotLocked = async (identityId: string): Promise<void> => {
  const seconds = await authRepository.lockRemainingSeconds(identityId);
  if (seconds > 0) throw new AppError(423, 'errors.account_locked', undefined, { minutes: Math.max(1, Math.ceil(seconds / 60)) });
};

const mail = async (user: User, kind: 'recovery_used' | 'regenerated' | 'disabled' | 'reset' | 'failed', left?: number): Promise<void> => {
  // 064: a person without an e-mail cannot be told by mail; the screen that asked still answers.
  if (!user.email) return;
  const t = translatorFor(user);
  await sendMail({ to: user.email, subject: t(`mail.factor_${kind}_subject`), text: t(`mail.factor_${kind}_body`, { left }), kind: `factor_${kind}` }).catch((err: unknown) =>
    logger.warn('Could not send a second-factor e-mail', { kind, error: (err as Error).message })
  );
};

/**
 * Audit 2026-10-19 (AUD-22): a sign-in code attempt counted *before* the code is checked — a failure keeps it (it is the
 * failure), anything else gives it back.
 */
export interface AttemptSlot {
  failures: number;
  spent: boolean;
}

/**
 * A wrong code or recovery code: it counts towards the same lock-out as a wrong password (the counter is shared and
 * generating a new secret never clears it), and the user is told by e-mail — at most one every 15 minutes.
 */
export const failAttempt = async (user: User, slot?: AttemptSlot): Promise<never> => {
  let failures: number;
  if (slot) {
    slot.spent = true; // the attempt counted before the check is this failure
    failures = slot.failures;
  } else {
    failures = await authRepository.recordLoginFailure(user.identity_id);
  }
  if (failures >= env.LOGIN_MAX_FAILURES) {
    await authRepository.lockAccount(user.identity_id);
    logger.warn('Account locked after repeated failed second-factor codes', { user_id: user.id });
  }
  if (await repo.claimFailureMail(user.id)) await mail(user, 'failed');
  throw new AppError(401, 'errors.mfa_code_invalid');
};

/**
 * Checks a current authenticator code: wrong → counted failure; right but already used → refused without counting
 * (a double submit is not an attack); right → the time step is claimed so the code cannot be used again.
 */
export const checkCode = async (user: User, code: string, slot?: AttemptSlot): Promise<void> => {
  if (!isEnrolled(user)) throw new AppError(409, 'errors.mfa_not_enrolled');
  const secret = open(user.totp_secret as unknown as SecretBox, totpAad(user.identity_id));
  const last = user.totp_last_step === null ? null : Number(user.totp_last_step);
  const step = totp.verify(secret, code, last);
  if (step === null) {
    if (totp.verify(secret, code, null) !== null) throw new AppError(401, 'errors.mfa_code_invalid');
    return failAttempt(user, slot);
  }
  if (!(await repo.claimStep(user.identity_id, step))) throw new AppError(401, 'errors.mfa_code_invalid');
};

/** Spends one recovery code (compare-and-swap, so a code cannot be spent twice); the user is told by e-mail. */
export const useRecoveryCode = async (user: User, input: string, slot?: AttemptSlot): Promise<number> => {
  const next = recoveryCodes.consume(user.recovery_codes, input);
  if (!next) return failAttempt(user, slot);
  const previous = recoveryCodes.asStored(user.recovery_codes);
  if (!(await repo.swapRecoveryCodes(user.identity_id, previous as unknown as Prisma.InputJsonValue, next as unknown as Prisma.InputJsonValue))) return failAttempt(user, slot);
  const left = recoveryCodes.remaining(next);
  await mail(user, 'recovery_used', left);
  return left;
};

/**
 * The second step of a sign-in: an authenticator code or a recovery code (the lock-out is checked first). Audit
 * 2026-10-19 (AUD-22): the attempt is counted before the code is checked, so a parallel burst of guesses gets at most the
 * lock-out's number checked — the rest are refused unchecked (423).
 */
export const verifyForSignIn = async (userId: string, input: { code?: string; recovery_code?: string }): Promise<void> => {
  const user = await requireUser(userId);
  await assertNotLocked(user.identity_id);
  const slot: AttemptSlot = { failures: await authRepository.recordLoginFailure(user.identity_id), spent: false };
  try {
    if (slot.failures > env.LOGIN_MAX_FAILURES) {
      await authRepository.lockAccount(user.identity_id);
      throw new AppError(423, 'errors.account_locked', undefined, { minutes: env.LOGIN_LOCK_MINUTES });
    }
    if (input.recovery_code) {
      await useRecoveryCode(user, input.recovery_code, slot);
      return;
    }
    await checkCode(user, input.code ?? '', slot);
  } finally {
    if (!slot.spent) await authRepository.releaseLoginAttempt(user.identity_id);
  }
};

// ---- set up ---------------------------------------------------------------------------------------------------------------

/** The secret and its `otpauth://` URI — generated once and held (10 minutes) until the first code confirms it. */
export const beginEnrolment = async (userId: string) => {
  const user = await requireUser(userId);
  if (isEnrolled(user)) throw new AppError(409, 'errors.mfa_already_enrolled');
  await assertNotLocked(user.identity_id);
  // #98: one secret per set-up, however many calls arrive together - the endpoint is where the duplicate was possible.
  const secret = await repo.pendingSecretFor(user.id, totp.generateSecret);
  // 064: the label the authenticator shows is the address when there is one, else the sign-in name.
  return { secret, otpauth_uri: totp.otpauthUri(user.email ?? user.username ?? 'clinic', secret, 'Clinic') };
};

/** The first valid code activates the factor and returns the ten recovery codes (shown once). */
export const confirmEnrolment = async (userId: string, code: string, meta: RequestMeta) => {
  const user = await requireUser(userId);
  if (isEnrolled(user)) throw new AppError(409, 'errors.mfa_already_enrolled');
  await assertNotLocked(user.identity_id);
  const pending = await repo.findPending(user.id);
  if (!pending) throw new AppError(409, 'errors.mfa_setup_expired');
  const step = totp.verify(pending, code, null);
  if (step === null) return failAttempt(user);

  const { plain, stored } = recoveryCodes.generate();
  await repo.enrol(user.identity_id, seal(pending, totpAad(user.identity_id)) as unknown as Prisma.InputJsonValue, step, stored as unknown as Prisma.InputJsonValue);
  await repo.deletePending(user.id);
  await audit(user, 'factor.enrol', { mfa_enrolled: { before: false, after: true } }, meta);
  logEvent('auth.factor.changed', { realm: 'clinic', change: 'enabled' });
  return { recovery_codes: plain };
};

// ---- self-service -----------------------------------------------------------------------------------------------------

/** New recovery codes (the old ones stop working); the current authenticator code is required. */
export const regenerate = async (userId: string, code: string, meta: RequestMeta) => {
  const user = await requireUser(userId);
  await assertNotLocked(user.identity_id);
  await checkCode(user, code);
  const { plain, stored } = recoveryCodes.generate();
  await repo.setRecoveryCodes(user.identity_id, stored as unknown as Prisma.InputJsonValue);
  await mail(user, 'regenerated');
  await audit(user, 'factor.recovery_codes', { recovery_codes: { before: null, after: 'replaced' } }, meta);
  logEvent('auth.factor.changed', { realm: 'clinic', change: 'codes_regenerated' });
  return { recovery_codes: plain };
};

/** Turns the factor off — refused (403) where it is required; the current code is required. */
export const disable = async (userId: string, code: string, meta: RequestMeta): Promise<void> => {
  const user = await requireUser(userId);
  if (await isRequired(user)) throw new AppError(403, 'errors.mfa_required');
  await assertNotLocked(user.identity_id);
  await checkCode(user, code);
  await repo.clear(user.identity_id);
  await mail(user, 'disabled');
  await audit(user, 'factor.disable', { mfa_enrolled: { before: true, after: false } }, meta);
  logEvent('auth.factor.changed', { realm: 'clinic', change: 'disabled' });
};

/**
 * An administrator (Users Write, never for oneself) or the platform clears someone's factor: the secret, the codes and the
 * enrolment date. The user is told by e-mail; where it is required they set up a new one at their next sign-in.
 * `organizationId` keeps a clinic's administrator from reaching another clinic's user.
 * 035 (§6 rule 31): the factor is the person's — when the person belongs to another clinic too, no single clinic may
 * clear it (409 `errors.factor_shared`); the platform owner resets a shared factor for the person (`resetShared`).
 */
export const reset = async (userId: string, organizationId: string, actor: { id: string | null; impersonator_id?: string | null; reason?: string }, meta: RequestMeta): Promise<void> => {
  const user = await repo.findFactorUserIn(userId, organizationId);
  if (!user) throw new AppError(404, 'errors.user_not_found');
  // Spec §6 rule 26 (MVP v1.29, audit AUD-18): a clinic actor resets an Owner's factor only as an Owner; platform
  // support (no clinic actor id) still resets it from the console after the identity check (§25 P39).
  if (actor.id) await permissionService.assertMayChangeOwnerAccount(actor.id, user.id);
  if ((await repo.otherLiveMemberships(user.identity_id, user.id)) > 0) throw new AppError(409, 'errors.factor_shared');
  await clearAndTell(user, actor, meta);
};

/**
 * 035 (§6 rule 31, contracts/console-identity.md): the platform owner clears a person's shared factor — recorded in each
 * clinic of the person (the console records its own entry). `members` = one membership per clinic, each read inside its
 * organisation by the caller.
 */
export const resetShared = async (members: { userId: string; organizationId: string }[], actor: { impersonator_id: string; reason: string }, meta: RequestMeta): Promise<void> => {
  let cleared = false;
  for (const member of members) {
    await runAsOrganization(member.organizationId, async () => {
      const user = await repo.findFactorUserIn(member.userId, member.organizationId);
      if (!user) return;
      await endSessionsOf(user.id);
      if (!cleared) {
        await repo.clear(user.identity_id);
        await authRepository.clearLoginFailures(user.identity_id);
        await mail(user, 'reset');
        logEvent('auth.factor.changed', { realm: 'clinic', change: 'reset' });
        cleared = true;
      }
      await audit(user, 'factor.reset', { mfa_enrolled: { before: isEnrolled(user), after: false }, reason: { before: null, after: actor.reason.slice(0, 300) } }, meta, { id: null, impersonator_id: actor.impersonator_id });
    });
  }
};

/** C2-14: a cleared factor ends the membership's sessions - whoever held one on the old factor signs in again. */
const endSessionsOf = (userId: string): Promise<unknown> => Promise.all([authRepository.revokeAllRefreshTokens(userId), authRepository.markRevokedBefore(userId)]);

const clearAndTell = async (user: User, actor: { id: string | null; impersonator_id?: string | null; reason?: string }, meta: RequestMeta): Promise<void> => {
  await repo.clear(user.identity_id);
  await authRepository.clearLoginFailures(user.identity_id);
  await endSessionsOf(user.id);
  await mail(user, 'reset');
  await audit(
    user,
    'factor.reset',
    { mfa_enrolled: { before: isEnrolled(user), after: false }, ...(actor.reason ? { reason: { before: null, after: actor.reason.slice(0, 300) } } : {}) },
    meta,
    actor
  );
  logEvent('auth.factor.changed', { realm: 'clinic', change: 'reset' });
};

const audit = (
  user: User,
  description: string,
  changes: Record<string, { before: unknown; after: unknown }>,
  meta: RequestMeta,
  actor: { id: string | null; impersonator_id?: string | null } = { id: user.id }
) =>
  auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: actor.id,
    ...(actor.impersonator_id ? { impersonator_id: actor.impersonator_id } : {}),
    action: 'update',
    entity_type: 'user',
    entity_id: user.id,
    description,
    changes,
    ip_address: meta.ip_address ?? null,
    user_agent: meta.user_agent ?? null,
  });
