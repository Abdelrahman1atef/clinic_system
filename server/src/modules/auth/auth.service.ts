import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import * as authRepository from './auth.repository';
import * as permissionService from '../permission/permission.service';
import { AuthUser } from '../../middleware/auth.middleware';
import { ACCESS_TOKEN_TTL_SECONDS, OPAQUE_TOKEN_BYTES, type RefreshSession } from './auth.constants';
import * as auditService from '../audit/audit.service';
import { cleanPreferences } from '../user/user.constants';
import { imageUrl } from '../../shared/images';

const HASH_ROUNDS = 10;

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface SessionContext {
  user_agent: string | null;
}

const opaqueToken = () => crypto.randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');

const signAccessToken = (payload: AuthUser) =>
  jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });

/** Issues the §6 pair: 15-minute JWT + 7-day opaque refresh token persisted in Redis. */
const issuePair = async (user: { id: string; email: string; branch_id: string; organization_id: string }, roles: string[], ctx: SessionContext) => {
  const payload: AuthUser = { id: user.id, email: user.email, branch_id: user.branch_id, organization_id: user.organization_id, roles };
  const token = signAccessToken(payload);
  const refresh_token = opaqueToken();
  const session: RefreshSession = {
    user_id: user.id,
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_agent: ctx.user_agent,
    issued_at: new Date().toISOString(),
  };
  try {
    await authRepository.saveRefreshToken(refresh_token, session);
  } catch (err) {
    // Never hand out a session we cannot revoke (spec edge case "Redis unavailable").
    logger.error('Cannot persist refresh token', { error: (err as Error).message });
    throw new AppError(503, 'errors.service_unavailable');
  }
  return { token, refresh_token, expires_in: ACCESS_TOKEN_TTL_SECONDS };
};

type SessionUser = NonNullable<Awaited<ReturnType<typeof authRepository.findUserById>>>;

/** The login payload for an authenticated user: roles, effective permissions, scopes and a fresh token pair. */
export const openSession = async (user: SessionUser, ctx: SessionContext) => {
  // Spec §6: role slugs travel in the token; the effective permissions let the client shape its UI
  // without a second request (the API re-resolves grants on every call — 003 research R1).
  const roles = await permissionService.rolesOfUser(user.id);
  const effective = (await permissionService.effectivePermissions(user.id)) ?? [];
  const permissions = permissionService.permissionKeys(effective);
  const scopes = permissionService.permissionScopes(effective);
  const [pair, organization, default_room] = await Promise.all([
    issuePair(user, roles, ctx),
    authRepository.findOrganizationBrief(user.organization_id),
    user.default_room_id ? authRepository.findRoomBrief(user.default_room_id) : Promise.resolve(null),
  ]);

  const { password_hash: _omitted, ...safeUser } = user;
  // MVP v1.6 §6 rule 9: the user's own interface preferences travel with the session (known keys only).
  // 021 US17: the organisation's name for the top bar (shown while there is no logo).
  // 021 US18: where the user menu reads the user's photo (null without one).
  // 021 US16 (FR-104): the default room by name, for the dashboard's *My card*.
  const avatar_url = imageUrl(`/users/${user.id}/avatar`, user.avatar);
  return { ...pair, user: { ...safeUser, avatar_url, default_room, organization, preferences: cleanPreferences(user.preferences), roles, permissions, scopes } };
};

export const loginUser = async (email: string, password: string, ctx: SessionContext) => {
  const user = await authRepository.findUserByEmail(email);
  if (!user) {
    // Unknown accounts never touch the counters (no enumeration).
    throw new AppError(401, 'errors.invalid_credentials');
  }

  // Spec §6 rule 8: a locked account refuses even the right password.
  const lockedFor = await authRepository.lockRemainingSeconds(user.id);
  if (lockedFor > 0) {
    throw new AppError(423, 'errors.account_locked', undefined, { minutes: Math.max(1, Math.ceil(lockedFor / 60)) });
  }

  const matches = await bcrypt.compare(password, user.password_hash);
  if (!matches) {
    const failures = await authRepository.recordLoginFailure(user.id);
    if (failures >= env.LOGIN_MAX_FAILURES) {
      await authRepository.lockAccount(user.id);
      logger.warn('Account locked after repeated failed logins', { user_id: user.id });
    }
    throw new AppError(401, 'errors.invalid_credentials');
  }

  return completeLogin(user, ctx);
};

/**
 * Everything a sign-in does once the credentials are proven: an inactive account is refused, the lockout counters
 * clear, `last_login_at` moves and the session opens. Shared by `loginUser` and the development-only quick login
 * (modules/dev), so both hand out exactly the same session.
 */
export const completeLogin = async (user: SessionUser, ctx: SessionContext) => {
  if (user.status !== 'active') {
    throw new AppError(403, 'errors.account_inactive');
  }

  await Promise.all([authRepository.clearLoginFailures(user.id), authRepository.updateLastLogin(user.id)]);

  return openSession(user, ctx);
};

/** Rotation: the presented token is consumed and a fresh pair issued (research R2). */
export const refreshSession = async (refreshToken: string, ctx: SessionContext) => {
  const session = await authRepository.consumeRefreshToken(refreshToken);
  if (!session) throw new AppError(401, 'errors.invalid_refresh_token');
  const user = await authRepository.findUserById(session.user_id);
  if (!user || user.status !== 'active') throw new AppError(401, 'errors.invalid_refresh_token');
  const roles = await permissionService.rolesOfUser(user.id);
  return issuePair(user, roles, ctx);
};

/** Idempotent: revokes one token or every token of the user (spec §6 "Logout (invalidate token)"). */
export const logout = async (userId: string, refreshToken: string | undefined, all: boolean) => {
  if (all) {
    await authRepository.revokeAllRefreshTokens(userId);
    return;
  }
  if (refreshToken) await authRepository.revokeRefreshToken(refreshToken);
};

/** Always succeeds from the caller's point of view; sends a single-use link for active accounts only. */
export const forgotPassword = async (email: string, t: Translate) => {
  const user = await authRepository.findUserByEmail(email);
  if (!user || user.status !== 'active') return;
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  const link = `${env.CLIENT_URL.replace(/\/$/, '')}/reset-password?token=${token}`;
  const name = `${user.first_name} ${user.last_name}`;
  const text = [t('mail.reset_greeting', { name }), '', t('mail.reset_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link, '', t('mail.reset_ignore')].join('\n');
  await sendMail({ to: user.email, subject: t('mail.reset_subject'), text });
};

export interface ResetMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Single-use link: sets the password, signs every device out, and (active accounts) opens a fresh session (015 R4). */
export const resetPassword = async (token: string, newPassword: string, ctx: SessionContext, meta: ResetMeta) => {
  const userId = await authRepository.consumeResetToken(token);
  if (!userId) throw new AppError(400, 'errors.invalid_reset_token');
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  await authRepository.updatePasswordById(userId, password_hash);
  // A password change signs every device out (FR-006) and lifts any lockout.
  await Promise.all([authRepository.revokeAllRefreshTokens(userId), authRepository.clearLoginFailures(userId)]);

  const user = await authRepository.findUserById(userId);
  if (!user) return null;
  const entry = { organization_id: user.organization_id, branch_id: user.branch_id, user_id: user.id, entity_type: 'user', entity_id: user.id, changes: null, ...meta };
  await auditService.record({ ...entry, action: 'update', description: 'password_reset' });
  if (user.status !== 'active') return null;

  await authRepository.updateLastLogin(user.id);
  const session = await openSession(user, ctx);
  await auditService.record({ ...entry, action: 'login', description: auditService.describe('login', 'user', user.id) });
  return session;
};

/** Kept for scripts/tests that reset a known account directly. */
export const resetUserPassword = async (email: string, newPassword: string) => {
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  await authRepository.updatePasswordByEmail(email, password_hash);
};
