import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import { isWeakPassword } from '../../shared/weak-passwords';
import { open, seal, isSecretBox, type SecretBox } from '../../shared/secret-box';
import * as totp from '../../shared/totp';
import * as recoveryCodes from '../../shared/recovery-codes';
import * as adminRepository from '../platform-admin/platform-admin.repository';
import * as passkeyRepository from './platform-passkey.repository';
import * as settingsService from '../platform-settings/platform-settings.service';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as supportSessionService from '../support-session/support-session.service';
import * as repo from './platform-auth.repository';
import { logEvent } from '../../shared/log/events';
import {
  ACCESS_TOKEN_TTL_SECONDS, MAX_FAILURES, PLATFORM_AUDIENCE, PLATFORM_ISSUER, SECOND_FACTOR, STEP_UP_TTL_SECONDS,
  opaqueToken, platformSecret, totpAad, type PlatformSession,
} from './platform-auth.constants';

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Admin = adminRepository.PlatformAdminRow;

export interface PlatformContext {
  user_agent: string | null;
  ip_address: string | null;
}

/** What the console shows about the signed-in administrator (never a hash, secret or code). */
export interface PublicAdmin {
  id: string;
  name: string;
  email: string;
  role: Admin['role'];
  status: Admin['status'];
  /** 030: the console theme (Light / Dark / System). */
  theme: Admin['theme'];
}

export const publicAdmin = (admin: Admin): PublicAdmin => ({
  id: admin.id, name: admin.name, email: admin.email, role: admin.role, status: admin.status, theme: admin.theme,
});

export interface PlatformTokenClaims {
  sub: string;
  role: Admin['role'];
  sid: string;
  iat_ms: number;
}

// ---- recovery codes (028: shared/recovery-codes.ts — scrypt, per-code salt) ----------------------------------------

export const generateRecoveryCodes = recoveryCodes.generate;

export const recoveryCodesLeft = (admin: Admin): number => recoveryCodes.remaining(admin.recovery_codes);

// ---- tokens and sessions --------------------------------------------------------------------------------------------

const signAccessToken = (admin: Admin, sid: string): string =>
  jwt.sign({ role: admin.role, sid, iat_ms: Date.now() }, platformSecret(), {
    algorithm: 'HS256',
    audience: PLATFORM_AUDIENCE,
    issuer: PLATFORM_ISSUER,
    subject: admin.id,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });

/** Verifies a platform access token; null for anything wrong (audience, issuer, signature, expiry). */
export const verifyAccessToken = (token: string): PlatformTokenClaims | null => {
  try {
    const claims = jwt.verify(token, platformSecret(), { algorithms: ['HS256'], audience: PLATFORM_AUDIENCE, issuer: PLATFORM_ISSUER }) as jwt.JwtPayload;
    if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string' || typeof claims.role !== 'string') return null;
    return { sub: claims.sub, role: claims.role as Admin['role'], sid: claims.sid, iat_ms: Number(claims.iat_ms ?? 0) };
  } catch {
    return null;
  }
};

export interface PlatformSessionResult {
  access_token: string;
  refreshToken: string;
  expires_in: number;
  admin: PublicAdmin;
}

export const startSession = async (
  admin: Admin, ctx: PlatformContext, sid: string = crypto.randomUUID(), armIdle = true
): Promise<PlatformSessionResult> => {
  const refreshToken = opaqueToken();
  const session: PlatformSession = { admin_id: admin.id, sid, issued_at: new Date().toISOString(), user_agent: ctx.user_agent };
  try {
    await repo.saveSession(refreshToken, session, armIdle);
  } catch (err) {
    logger.error('Cannot persist a platform session', { error: (err as Error).message });
    throw new AppError(503, 'errors.service_unavailable');
  }
  logEvent('auth.login.succeeded', { realm: 'platform', method: SECOND_FACTOR ? 'code' : 'password' });
  return { access_token: signAccessToken(admin, sid), refreshToken, expires_in: ACCESS_TOKEN_TTL_SECONDS, admin: publicAdmin(admin) };
};

// ---- attempts --------------------------------------------------------------------------------------------------------

export const assertNotLocked = async (adminId: string): Promise<void> => {
  const seconds = await repo.lockRemainingSeconds(adminId);
  if (seconds > 0) throw new AppError(423, 'errors.account_locked', { retry_after_seconds: seconds }, { minutes: Math.max(1, Math.ceil(seconds / 60)) });
};

/** One shared counter for password, code and recovery code; the failing call answers with the right error. */
export const failAttempt = async (adminId: string, key: string, ip: string | null = null): Promise<never> => {
  const result = await repo.recordFailure(adminId, MAX_FAILURES);
  if (result.lockedForSeconds > 0) {
    logEvent('auth.account.locked', { realm: 'platform', seconds: result.lockedForSeconds });
  }
  logEvent('auth.login.failed', { realm: 'platform', reason: key === 'errors.invalid_credentials' ? 'wrong_password' : 'factor_failed', ip });
  throw new AppError(401, key);
};

/**
 * C2-06: the password check of sign-in and of the password change. The attempt is counted before bcrypt runs (`reserveAttempt`), so parallel requests
 * cannot all pass the lock check; a right password gives its attempt back, a wrong one stays counted and the attempt that reaches the limit locks the
 * account. Returns whether the password is right; throws 423 while the account is locked.
 */
const checkPassword = async (admin: { id: string; password_hash: string }, password: string, ip: string | null): Promise<boolean> => {
  await assertNotLocked(admin.id);
  const reserved = await repo.reserveAttempt(admin.id, MAX_FAILURES);
  if (reserved.lockedForSeconds > 0) {
    logEvent('auth.account.locked', { realm: 'platform', seconds: reserved.lockedForSeconds });
    await assertNotLocked(admin.id);
  }
  if (await bcrypt.compare(password, admin.password_hash)) {
    await repo.releaseAttempt(admin.id);
    return true;
  }
  const lockedFor = await repo.settleFailure(admin.id, reserved.attempt, MAX_FAILURES);
  if (lockedFor > 0) logEvent('auth.account.locked', { realm: 'platform', seconds: lockedFor });
  logEvent('auth.login.failed', { realm: 'platform', reason: 'wrong_password', ip });
  return false;
};

/**
 * The second step (authenticator code, recovery code) counts its attempt BEFORE the code is compared, like the password does, on the same counter:
 * the challenge token is not consumed per attempt, so check-then-act would let parallel guesses all pass the lock check. Returns the attempt number.
 */
const reserveFactorAttempt = async (adminId: string): Promise<number> => {
  await assertNotLocked(adminId);
  const reserved = await repo.reserveAttempt(adminId, MAX_FAILURES);
  if (reserved.lockedForSeconds > 0) {
    logEvent('auth.account.locked', { realm: 'platform', seconds: reserved.lockedForSeconds });
    await assertNotLocked(adminId);
  }
  return reserved.attempt;
};

/** A reserved attempt whose code was wrong stays counted; the attempt that reaches the limit locks the account. */
const failReservedAttempt = async (adminId: string, attempt: number, key: string, ip: string | null): Promise<never> => {
  const lockedFor = await repo.settleFailure(adminId, attempt, MAX_FAILURES);
  if (lockedFor > 0) logEvent('auth.account.locked', { realm: 'platform', seconds: lockedFor });
  logEvent('auth.login.failed', { realm: 'platform', reason: 'factor_failed', ip });
  throw new AppError(401, key);
};

// ---- sign-in ----------------------------------------------------------------------------------------------------------

const DUMMY_HASH = bcrypt.hashSync('not-a-real-platform-password', 10);

export interface LoginResult {
  challenge: 'code' | 'factor_setup';
  challenge_token: string;
  /** 028 US10: the second steps on offer - `passkey` first when the administrator has one. Absent during factor set-up. */
  factors?: Array<'passkey' | 'code'>;
}

export const login = async (email: string, password: string, ctx: PlatformContext): Promise<LoginResult | PlatformSessionResult> => {
  const admin = await adminRepository.findByEmail(email);
  if (!admin || !admin.password_hash || admin.status === 'deactivated' || admin.status === 'invited') {
    // Same work and same answer as a wrong password: no enumeration of administrators.
    await bcrypt.compare(password, admin?.password_hash ?? DUMMY_HASH);
    logEvent('auth.login.failed', { realm: 'platform', reason: 'unknown_account', ip: ctx.ip_address ?? null });
    throw new AppError(401, 'errors.invalid_credentials');
  }
  if (!(await checkPassword({ id: admin.id, password_hash: admin.password_hash }, password, ctx.ip_address ?? null))) throw new AppError(401, 'errors.invalid_credentials');

  // #694: with no second step the password is the whole sign-in. The challenge, the passkeys and the code paths below are untouched, so this branch
  // is what a reversal removes.
  if (!SECOND_FACTOR) {
    // An administrator left `pending_factor` by the old flow has nothing left to set up. Clearing the status here rather than only at creation keeps
    // the state from outliving the step: every guarded route reads `status === 'active'`, so the alternative is a session that signs in and is refused.
    const signedIn = admin.status === 'pending_factor' ? await adminRepository.update(admin.id, { status: 'active' }) : admin;
    // The counter is cleared where the challenge flow cleared it - after the last step of a successful sign-in. `checkPassword` only gives its own
    // reservation back, so without this a person who mistyped four times and then signed in carried those four failures into their next session, and the
    // fifth wrong attempt locked an account whose owner had already proved the password.
    await repo.clearFailures(admin.id);
    // And the other thing the second step used to do: `verifyFactor` records the sign-in on the account. Without it an operator's last sign-in would stop
    // moving on the console's own list, which is the record an owner reads when someone asks who has been in.
    await adminRepository.touchLogin(admin.id);
    // What deliberately does not run here is `codeSignInPolicy`. It recorded `auth.factor_downgrade` / `auth.factor_recovery` and mailed the operator when a
    // **code** was used by someone holding passkeys, and returned `register_passkey` so the console asked them to enrol one. No code is used on this path,
    // so there is no downgrade to record and no recovery to announce - the audit trail says `auth.login.succeeded` with `method: password`, which is what
    // happened. The consequence worth knowing: an operator is never *prompted* to register a passkey now, because the prompt was a consequence of a code
    // sign-in; passkeys still work for step-up where an operator has one.
    return startSession(signedIn, ctx);
  }

  const purpose = admin.status === 'pending_factor' ? 'factor_setup' : 'code';
  const token = opaqueToken(32);
  await repo.saveChallenge(token, { admin_id: admin.id, purpose });
  if (purpose === 'factor_setup') return { challenge: purpose, challenge_token: token };
  const factors: Array<'passkey' | 'code'> = (await passkeyRepository.countForAdmin(admin.id)) > 0 ? ['passkey', 'code'] : ['code'];
  return { challenge: purpose, challenge_token: token, factors };
};

/**
 * 028 US10 (P53, P54): a code (or recovery code) sign-in by an administrator who has passkeys is a step down. Under
 * *passkey required* with two or more passkeys it is the recovery path (`auth.factor_recovery`, the console then asks to
 * register a new passkey); otherwise it is recorded as `auth.factor_downgrade`. Never refused: a lost passkey must not lock
 * an operator out.
 */
const codeSignInPolicy = async (admin: Admin, t: Translate): Promise<{ register_passkey?: true }> => {
  const count = await passkeyRepository.countForAdmin(admin.id);
  if (count === 0) return {};
  const recovery = count >= 2 && (await settingsService.passkeyRequired());
  platformAuditService.recordQuietly({
    platform_admin_id: admin.id,
    role: admin.role,
    action: recovery ? 'auth.factor_recovery' : 'auth.factor_downgrade',
    target_type: 'platform_admin',
    target_id: admin.id,
    outcome: 'success',
    changes: { passkeys: count },
  });
  if (recovery) await factorMail(admin, t, 'factor_recovery');
  return recovery ? { register_passkey: true } : {};
};

export const challengeOf = async (token: string, purpose: 'code' | 'factor_setup') => {
  const challenge = await repo.findChallenge(token);
  if (!challenge || challenge.purpose !== purpose) throw new AppError(401, 'errors.platform_unauthorized');
  const admin = await adminRepository.findById(challenge.admin_id);
  if (!admin || admin.status === 'deactivated' || admin.status === 'invited') throw new AppError(401, 'errors.platform_unauthorized');
  return { challenge, admin };
};

/** `POST /auth/factor/setup`: the secret and its `otpauth://` URI — generated once per challenge, held until confirmed. */
export const startFactorSetup = async (challengeToken: string) => {
  const { challenge, admin } = await challengeOf(challengeToken, 'factor_setup');
  await assertNotLocked(admin.id);
  const secret = challenge.pending_secret ?? totp.generateSecret();
  if (!challenge.pending_secret) await repo.updateChallenge(challengeToken, { ...challenge, pending_secret: secret });
  return { otpauth_uri: totp.otpauthUri(admin.email, secret), secret };
};

/** A security e-mail to an administrator (never blocks the action it reports on). */
export const securityMail = async (admin: Admin, t: Translate, kind: string, params: Record<string, unknown> = {}) => {
  const subject = t(`platform_mail.${kind}_subject`);
  const text = t(`platform_mail.${kind}_body`, params);
  await sendMail({ to: admin.email, subject, text, kind: `platform_${kind}` }).catch((err: unknown) =>
    logger.warn('Could not send a platform security e-mail', { kind, error: (err as Error).message })
  );
};

export const factorMail = (admin: Admin, t: Translate, kind: 'factor_changed' | 'recovery_used' | 'password_changed' | 'factor_recovery', left?: number) =>
  securityMail(admin, t, kind, { left });

/** `POST /auth/factor/confirm`: the first valid code activates the factor and returns the recovery codes (shown once). */
export const confirmFactor = async (challengeToken: string, code: string, ctx: PlatformContext, t: Translate) => {
  const { challenge, admin } = await challengeOf(challengeToken, 'factor_setup');
  await assertNotLocked(admin.id);
  if (!challenge.pending_secret) throw new AppError(409, 'errors.code_invalid');
  const attempt = await reserveFactorAttempt(admin.id);
  const step = totp.verify(challenge.pending_secret, code, null);
  if (step === null) return failReservedAttempt(admin.id, attempt, 'errors.code_invalid', ctx.ip_address ?? null);

  const { plain, stored } = generateRecoveryCodes();
  const reEnrolment = admin.factor_enrolled_at !== null;
  const sealed = seal(challenge.pending_secret, totpAad(admin.id));
  await adminRepository.update(admin.id, {
    totp_secret: sealed as unknown as Prisma.InputJsonValue,
    totp_last_step: BigInt(step),
    recovery_codes: stored as unknown as Prisma.InputJsonValue,
    status: 'active',
    factor_enrolled_at: new Date(),
    last_login_at: new Date(),
  });
  await repo.deleteChallenge(challengeToken);
  await repo.clearFailures(admin.id);
  const fresh = (await adminRepository.findById(admin.id)) as Admin;
  if (reEnrolment) await factorMail(fresh, t, 'factor_changed');
  const session = await startSession(fresh, ctx);
  return { ...session, recovery_codes: plain };
};

/** `POST /auth/factor/verify`: a code or a recovery code completes the sign-in. */
export const verifyFactor = async (challengeToken: string, input: { code?: string; recovery_code?: string }, ctx: PlatformContext, t: Translate) => {
  const { admin } = await challengeOf(challengeToken, 'code');
  await assertNotLocked(admin.id);

  if (input.recovery_code) {
    const attempt = await reserveFactorAttempt(admin.id);
    const next = recoveryCodes.consume(admin.recovery_codes, input.recovery_code);
    if (!next) return failReservedAttempt(admin.id, attempt, 'errors.code_invalid', ctx.ip_address ?? null);
    const codes = recoveryCodes.asStored(admin.recovery_codes);
    const swapped = await adminRepository.swapRecoveryCodes(admin.id, codes as unknown as Prisma.InputJsonValue, next as unknown as Prisma.InputJsonValue);
    if (!swapped) return failReservedAttempt(admin.id, attempt, 'errors.code_invalid', ctx.ip_address ?? null);
    await repo.deleteChallenge(challengeToken);
    await repo.clearFailures(admin.id);
    await adminRepository.touchLogin(admin.id);
    const fresh = (await adminRepository.findById(admin.id)) as Admin;
    await factorMail(fresh, t, 'recovery_used', recoveryCodesLeft(fresh));
    const policy = await codeSignInPolicy(fresh, t);
    return { ...(await startSession(fresh, ctx)), recovery_codes_left: recoveryCodesLeft(fresh), ...policy };
  }

  await checkCode(admin, input.code ?? '', ctx.ip_address ?? null);
  await repo.deleteChallenge(challengeToken);
  await repo.clearFailures(admin.id);
  await adminRepository.touchLogin(admin.id);
  const policy = await codeSignInPolicy(admin, t);
  return { ...(await startSession(admin, ctx)), recovery_codes_left: recoveryCodesLeft(admin), ...policy };
};

/** A current code for an enrolled factor: wrong → `code_invalid`; right but already used → `code_already_used`. */
const checkCode = async (admin: Admin, code: string, ip: string | null = null): Promise<void> => {
  if (!isSecretBox(admin.totp_secret)) throw new AppError(409, 'errors.code_invalid');
  const secret = open(admin.totp_secret as unknown as SecretBox, totpAad(admin.id));
  const last = admin.totp_last_step === null ? null : Number(admin.totp_last_step);
  const attempt = await reserveFactorAttempt(admin.id);
  const fresh = totp.verify(secret, code, last);
  if (fresh === null) {
    const anyStep = totp.verify(secret, code, null);
    if (anyStep !== null) {
      await repo.releaseAttempt(admin.id); // a right code used before is refused, not counted as a wrong guess
      throw new AppError(401, 'errors.code_already_used');
    }
    return failReservedAttempt(admin.id, attempt, 'errors.code_invalid', ip);
  }
  if (!(await adminRepository.claimTotpStep(admin.id, fresh))) {
    await repo.releaseAttempt(admin.id);
    throw new AppError(401, 'errors.code_already_used');
  }
};

// ---- refresh, logout, step-up, me ------------------------------------------------------------------------------------

export const refresh = async (refreshToken: string, ctx: PlatformContext) => {
  const session = await repo.consumeSession(refreshToken);
  if (!session) throw new AppError(401, 'errors.invalid_refresh_token');
  if (!(await repo.hasIdle(session.sid))) {
    await repo.endSession(session.sid);
    throw new AppError(401, 'errors.platform_session_idle');
  }
  const admin = await adminRepository.findById(session.admin_id);
  if (!admin || admin.status !== 'active') {
    await repo.endSession(session.sid);
    throw new AppError(401, 'errors.invalid_refresh_token');
  }
  // A refresh is not activity (audit A11a-1): the idle marker keeps counting down.
  return startSession(admin, ctx, session.sid, false);
};

export const logout = async (refreshToken: string | undefined): Promise<void> => {
  if (!refreshToken) return;
  const session = await repo.consumeSession(refreshToken);
  if (session) {
    await repo.endSession(session.sid);
    // 028 (P48): signing out of the console ends the clinic support sessions this administrator opened.
    await supportSessionService.endAllFor({ platform_admin_id: session.admin_id }, 'operator_signed_out');
    logEvent('auth.logout', { realm: 'platform', all_devices: false });
  }
};

/**
 * `POST /auth/step-up`: a fresh credential opens a five-minute window for the session's sensitive actions.
 *
 * #694: with the second factor gone the credential is the **password**, re-entered. That is a deliberate step down from something held to something
 * known, not a relaxation: a stolen session is exactly what a step-up exists to stop, and the console reaches every clinic, so the gate has to keep
 * gating. It is a re-entry, not a sign-in - no session is created, no token is issued, and the account and session must already be live. It is counted
 * on the same attempt counter as the password step of sign-in, so it locks like one: a step-up that can be guessed is worse than none, because it
 * looks like one.
 */
export const stepUp = async (adminId: string, sid: string, input: { code?: string; password?: string }) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin || admin.status !== 'active') throw new AppError(401, 'errors.platform_unauthorized');
  await assertNotLocked(admin.id);
  if (SECOND_FACTOR) {
    await checkCode(admin, String(input.code ?? ''));
  } else {
    // Fails closed: a wrong password, a locked account, or a password hash that is somehow absent all leave the window shut.
    if (!admin.password_hash) throw new AppError(401, 'errors.invalid_credentials');
    if (!(await checkPassword({ id: admin.id, password_hash: admin.password_hash }, String(input.password ?? ''), null))) {
      throw new AppError(401, 'errors.invalid_credentials');
    }
  }
  await repo.clearFailures(admin.id);
  await repo.grantStepUp(sid);
  return { valid_until: new Date(Date.now() + STEP_UP_TTL_SECONDS * 1000).toISOString() };
};

export const me = async (adminId: string) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin) throw new AppError(401, 'errors.platform_unauthorized');
  return { admin: publicAdmin(admin), recovery_codes_left: recoveryCodesLeft(admin) };
};

/** 030 (MVP v1.25 §3 T3): the administrator's own console theme — a display setting, no step-up. */
export const setTheme = async (adminId: string, theme: Admin['theme']) => {
  const admin = await adminRepository.update(adminId, { theme });
  return { theme: admin.theme };
};

// ---- own account ---------------------------------------------------------------------------------------------------------

export const changePassword = async (adminId: string, sid: string, current: string, next: string, t: Translate) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin || !admin.password_hash) throw new AppError(401, 'errors.platform_unauthorized');
  // C2-06: a stolen session must not be able to guess the current password without limit - the same counter and lock as sign-in.
  if (!(await checkPassword({ id: admin.id, password_hash: admin.password_hash }, current, null))) throw new AppError(401, 'errors.invalid_credentials');
  if (await bcrypt.compare(next, admin.password_hash)) throw new AppError(422, 'errors.password_same_as_current');
  if (isWeakPassword(next)) throw new AppError(422, 'validation.password_weak', [{ field: 'new_password', key: 'validation.password_weak' }]);
  await adminRepository.update(admin.id, { password_hash: await bcrypt.hash(next, 12) });
  await repo.revokeAdminSessions(admin.id, sid);
  await factorMail(admin, t, 'password_changed');
};

export const regenerateRecoveryCodes = async (adminId: string, t: Translate) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin) throw new AppError(401, 'errors.platform_unauthorized');
  const { plain, stored } = generateRecoveryCodes();
  await adminRepository.update(admin.id, { recovery_codes: stored as unknown as Prisma.InputJsonValue });
  await factorMail(admin, t, 'factor_changed');
  return { recovery_codes: plain };
};

// ---- invitations -----------------------------------------------------------------------------------------------------------

/** Creates the invitation token for an administrator and e-mails the link. */
export const sendInvitation = async (admin: Admin, t: Translate): Promise<void> => {
  const token = opaqueToken(32);
  await repo.saveInvite(token, admin.id);
  const link = `${env.ADMIN_URL.replace(/\/$/, '')}/accept-invite?token=${token}`;
  const text = [t('platform_mail.invite_body', { role: admin.role.replace('platform_', ''), minutes: 60 }), link].join('\n');
  await sendMail({ to: admin.email, subject: t('platform_mail.invite_subject'), text, kind: 'platform_invite' });
};

export const acceptInvite = async (token: string, password: string, ctx: PlatformContext): Promise<LoginResult | PlatformSessionResult> => {
  const adminId = await repo.consumeInvite(token);
  const admin = adminId ? await adminRepository.findById(adminId) : null;
  if (!admin || admin.status !== 'invited') throw new AppError(401, 'errors.invalid_invitation');
  if (isWeakPassword(password)) throw new AppError(422, 'validation.password_weak', [{ field: 'password', key: 'validation.password_weak' }]);
  // #694: the password the administrator has just chosen is the credential; there is no set-up step to land on, so the invitation ends in a session
  // and in `active`, which is what every guarded route reads.
  if (!SECOND_FACTOR) {
    const activated = await adminRepository.update(admin.id, { password_hash: await bcrypt.hash(password, 12), status: 'active' });
    // The invitation ends in a session the way a sign-in does, so it clears the counter and records the sign-in for the same reasons.
    await repo.clearFailures(admin.id);
    await adminRepository.touchLogin(admin.id);
    return startSession(activated, ctx);
  }
  await adminRepository.update(admin.id, { password_hash: await bcrypt.hash(password, 12), status: 'pending_factor' });
  const challenge = opaqueToken(32);
  await repo.saveChallenge(challenge, { admin_id: admin.id, purpose: 'factor_setup' });
  return { challenge: 'factor_setup', challenge_token: challenge };
};

/** Ends every session of an administrator at once (deactivation, factor reset). */
export const revokeAllSessions = async (adminId: string): Promise<void> => {
  await repo.markRevokedBefore(adminId);
  await repo.revokeAdminSessions(adminId);
};

export const touchSession = (sid: string) => repo.touchIdle(sid);
export const accessRevokedBefore = (adminId: string) => repo.revokedBefore(adminId);
export const hasStepUp = (sid: string) => repo.hasStepUp(sid);
export const peekRefresh = (token: string) => repo.peekSession(token);

/**
 * DEVELOPMENT ONLY (modules/dev, mounted solely with NODE_ENV=development and DEV_QUICK_LOGIN=true): opens a console
 * session for an administrator without a password or code, with step-up already granted so risky actions need no code.
 */
export const quickSession = async (admin: Admin, ctx: PlatformContext) => {
  const sid = crypto.randomUUID();
  const session = await startSession(admin, ctx, sid);
  await repo.grantStepUp(sid);
  await adminRepository.touchLogin(admin.id);
  return { ...session, recovery_codes_left: recoveryCodesLeft(admin) };
};
