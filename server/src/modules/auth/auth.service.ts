import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import * as authRepository from './auth.repository';
import * as permissionService from '../permission/permission.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { AuthUser } from '../../middleware/auth.middleware';
import { recordFailure } from '../../middleware/rate-limit.middleware';
import { ACCESS_TOKEN_TTL_SECONDS, OPAQUE_TOKEN_BYTES, type RefreshSession } from './auth.constants';
import * as auditService from '../audit/audit.service';
import { cleanPreferences } from '../user/user.constants';
import { imageUrl } from '../../shared/images';
import { bannerOf, canSignIn, statusOf, trialDaysLeft } from '../../shared/tenant-status';
import { runAsOrganization } from '../../shared/request-context';

const HASH_ROUNDS = 10;

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface SessionContext {
  user_agent: string | null;
  /** 026 (R8): the client address — only the sign-in path uses it, to count a failed attempt against it. */
  ip_address?: string | null;
}

export interface SupportContact {
  phone?: string;
  whatsapp?: string;
  email?: string;
}

/** 026 (D19, FR-056): the configured support contact, or `null` when nothing is configured. */
export const supportContact = (): SupportContact | null => {
  const contact: SupportContact = {};
  if (env.SUPPORT_PHONE) contact.phone = env.SUPPORT_PHONE;
  if (env.SUPPORT_WHATSAPP) contact.whatsapp = env.SUPPORT_WHATSAPP;
  if (env.SUPPORT_EMAIL) contact.email = env.SUPPORT_EMAIL;
  return Object.keys(contact).length ? contact : null;
};

const opaqueToken = () => crypto.randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');

/** 026 (R6): `iat_ms` is a custom millisecond-precision claim — the built-in `iat` is seconds, too coarse for
 * `authenticate` to compare reliably against `auth:revoked-before:<user>` right after a revoking write. */
const signAccessToken = (payload: AuthUser, issuedAtMs: number) =>
  jwt.sign({ ...payload, iat_ms: issuedAtMs }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });

/** Issues the §6 pair: 15-minute JWT + 7-day opaque refresh token persisted (hashed) in Redis. */
const issuePair = async (user: { id: string; email: string; branch_id: string; organization_id: string }, roles: string[], ctx: SessionContext) => {
  const payload: AuthUser = { id: user.id, email: user.email, branch_id: user.branch_id, organization_id: user.organization_id, roles };
  const token = signAccessToken(payload, Date.now());
  const refreshToken = opaqueToken();
  const session: RefreshSession = {
    user_id: user.id,
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_agent: ctx.user_agent,
    issued_at: new Date().toISOString(),
  };
  try {
    await authRepository.saveRefreshToken(refreshToken, session);
  } catch (err) {
    // Never hand out a session we cannot revoke (spec edge case "Redis unavailable").
    logger.error('Cannot persist refresh token', { error: (err as Error).message });
    throw new AppError(503, 'errors.service_unavailable');
  }
  return { token, refreshToken, expires_in: ACCESS_TOKEN_TTL_SECONDS };
};

type SessionUser = NonNullable<Awaited<ReturnType<typeof authRepository.findUserById>>>;

/**
 * The login payload for an authenticated user: roles, effective permissions, scopes, a fresh token pair and the
 * support contact (D19). `refreshToken` is for the *controller* to set as the session cookie (026 R1) — it is
 * never part of the object a caller sends to the client.
 */
export const openSession = (user: SessionUser, ctx: SessionContext) =>
  // 028: everything the payload reads (roles, grants, organisation, room) is the user's own organisation's.
  runAsOrganization(user.organization_id, () => buildSession(user, ctx));

const buildSession = async (user: SessionUser, ctx: SessionContext) => {
  // Spec §6: role slugs travel in the token; the effective permissions let the client shape its UI
  // without a second request (the API re-resolves grants on every call — 003 research R1).
  const roles = await permissionService.rolesOfUser(user.id);
  const effective = (await permissionService.effectivePermissions(user.id)) ?? [];
  const permissions = permissionService.permissionKeys(effective);
  const scopes = permissionService.permissionScopes(effective);
  const [pair, organizationBrief, default_room, tenantStatus, entitlements] = await Promise.all([
    issuePair(user, roles, ctx),
    authRepository.findOrganizationBrief(user.organization_id),
    user.default_room_id ? authRepository.findRoomBrief(user.default_room_id) : Promise.resolve(null),
    statusOf(user.organization_id),
    entitlementService.resolve(user.organization_id),
  ]);
  // 027 (MVP v1.22 §25 P11): the clinic's lifecycle status and the banner this user should see (null = none).
  const organization = organizationBrief
    ? {
        ...organizationBrief,
        status: tenantStatus,
        banner: bannerOf(tenantStatus, roles.includes('owner'), { cause: organizationBrief.status_cause, endsAt: organizationBrief.trial_ends_at }),
        trial_days_left: tenantStatus === 'trialing' ? trialDaysLeft(organizationBrief.trial_ends_at) : null,
      }
    : organizationBrief;

  const { password_hash: _omitted, ...safeUser } = user;
  // MVP v1.6 §6 rule 9: the user's own interface preferences travel with the session (known keys only).
  // 021 US17: the organisation's name for the top bar (shown while there is no logo).
  // 021 US18: where the user menu reads the user's photo (null without one).
  // 021 US16 (FR-104): the default room by name, for the dashboard's *My card*.
  const avatar_url = imageUrl(`/users/${user.id}/avatar`, user.avatar);
  return {
    token: pair.token,
    expires_in: pair.expires_in,
    refreshToken: pair.refreshToken,
    user: { ...safeUser, avatar_url, default_room, organization, preferences: cleanPreferences(user.preferences), roles, permissions, scopes, ...entitlementPayload(entitlements) },
    support: supportContact(),
  };
};

/** 028: what the client needs to hide tools and lock record modules (the permissions are already narrowed). */
const entitlementPayload = (e: entitlementService.Entitlements) => ({
  modules: e.modules,
  read_only_modules: e.readOnlyModules,
  features: e.features,
});

/** D5/R8: counts a failed sign-in against its address (successful sign-ins never count). */
const recordAddressFailure = async (ctx: SessionContext) => {
  if (!ctx.ip_address) return;
  await recordFailure('signin', ctx.ip_address, 15 * 60, env.RATE_LIMIT_SIGNIN).catch((err: unknown) =>
    logger.warn('Could not record a sign-in failure against its address', { error: (err as Error).message })
  );
};

export const loginUser = async (email: string, password: string, ctx: SessionContext) => {
  const user = await authRepository.findUserByEmail(email);
  if (!user) {
    // Unknown accounts never touch the per-account counters (no enumeration) — the per-address bucket still does.
    await recordAddressFailure(ctx);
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
    await recordAddressFailure(ctx);
    throw new AppError(401, 'errors.invalid_credentials');
  }

  return completeLogin(user, ctx);
};

/**
 * Everything a sign-in does once the credentials are proven: an inactive account is refused, the lockout counters
 * clear, `last_login_at` moves and the session opens. Shared by `loginUser` and the development-only quick login
 * (modules/dev), so both hand out exactly the same session.
 */
/**
 * 027 (MVP v1.22 §25 P11): a cancelled organisation lets only its Owners sign in (everyone else: 403
 * `errors.organization_cancelled`); every other status lets everyone in (a suspended clinic is read-only, not locked).
 */
const assertTenantAllowsSignIn = (user: { id: string; organization_id: string }): Promise<void> =>
  runAsOrganization(user.organization_id, async () => {
    const status = await statusOf(user.organization_id);
    if (status !== 'cancelled') return;
    const roles = await permissionService.rolesOfUser(user.id);
    if (!canSignIn(status, roles.includes('owner'))) throw new AppError(403, 'errors.organization_cancelled');
  });

export const completeLogin = async (user: SessionUser, ctx: SessionContext) => {
  if (user.status !== 'active') {
    throw new AppError(403, 'errors.account_inactive');
  }
  await assertTenantAllowsSignIn(user);

  await Promise.all([authRepository.clearLoginFailures(user.id), authRepository.updateLastLogin(user.id)]);

  return openSession(user, ctx);
};

export interface RefreshResult {
  /** The session payload (no `refreshToken` leaked to a caller that forgets to strip it — see below). */
  session: Awaited<ReturnType<typeof openSession>>;
  /** `true`: a new cookie must be set. `false`: the grace path answered without rotating (026 R3/R4/D3). */
  rotated: boolean;
}

/**
 * Rotation with a grace window and reuse detection (026 R3, R4, FR-004):
 *  1. the presented token is found and consumed → rotate: issue a fresh pair, mark the old one as rotated (grace
 *     + spent) and return the new session with `rotated: true` (the controller sets the new cookie).
 *  2. not found, but still within the grace window of its own rotation → another tab already won the race; answer
 *     with a fresh access token under the *same* session, `rotated: false` (no new Set-Cookie — the browser
 *     already holds the winning tab's cookie).
 *  3. not found, grace expired, but it was spent → presented again well after rotation: theft. Revoke every
 *     session of the user and refuse.
 *  4. never existed (or already fully expired): refuse.
 */
export const refreshSession = async (refreshToken: string, ctx: SessionContext): Promise<RefreshResult> => {
  const consumed = await authRepository.consumeRefreshToken(refreshToken);
  if (consumed) {
    const user = await authRepository.findUserById(consumed.user_id);
    if (!user || user.status !== 'active') throw new AppError(401, 'errors.invalid_refresh_token');
    await assertTenantAllowsSignIn(user);
    const session = await openSession(user, ctx);
    await authRepository.markRotated(refreshToken, consumed.user_id);
    return { session, rotated: true };
  }

  const grace = await authRepository.findGrace(refreshToken);
  if (grace) {
    const user = await authRepository.findUserById(grace.user_id);
    if (!user || user.status !== 'active') throw new AppError(401, 'errors.invalid_refresh_token');
    await assertTenantAllowsSignIn(user);
    const session = await openSession(user, ctx);
    return { session, rotated: false };
  }

  const usedBy = await authRepository.findUsedBy(refreshToken);
  if (usedBy) {
    await revokeUser(usedBy);
    throw new AppError(401, 'errors.session_reused');
  }

  throw new AppError(401, 'errors.invalid_refresh_token');
};

/** 026 (R6, D4): ends every session of this user and makes their current access token refused on its next use. */
/** 027: seconds a user stays locked out after repeated failures (0 = not locked) — the console's staff list shows it. */
export const lockRemainingSeconds = (userId: string): Promise<number> => authRepository.lockRemainingSeconds(userId);

/** 027 (T067): `GET /auth/status` — the organisation's status and this user's banner, for the clinic app to re-read cheaply. */
export const tenantStatusFor = async (user: { id: string; organization_id: string }) => {
  const status = await statusOf(user.organization_id);
  const roles = await permissionService.rolesOfUser(user.id);
  const [brief, entitlements] = await Promise.all([authRepository.findOrganizationBrief(user.organization_id), entitlementService.resolve(user.organization_id)]);
  return {
    organization: {
      id: user.organization_id,
      status,
      banner: bannerOf(status, roles.includes('owner'), { cause: brief?.status_cause, endsAt: brief?.trial_ends_at }),
      plan: brief?.plan ?? null,
      trial_ends_at: brief?.trial_ends_at ?? null,
      trial_days_left: status === 'trialing' ? trialDaysLeft(brief?.trial_ends_at) : null,
    },
    ...entitlementPayload(entitlements),
  };
};

export const revokeUser = async (userId: string): Promise<void> => {
  await Promise.all([authRepository.revokeAllRefreshTokens(userId), authRepository.markRevokedBefore(userId)]);
};

/**
 * Idempotent (026 D2): reads the cookie's session without rotating it; a missing/unknown cookie changes nothing
 * and audits nothing. Returns the affected user's id so the controller can record the audit entry (the route has
 * no JWT to resolve an actor from — 026 R2) — `null` when there was nothing to revoke.
 */
export const logout = async (refreshToken: string | undefined, all: boolean): Promise<{ userId: string; organizationId: string; branchId: string } | null> => {
  if (!refreshToken) return null;
  const session = await authRepository.peekRefreshToken(refreshToken);
  if (!session) return null;
  if (all) await revokeUser(session.user_id);
  else await authRepository.revokeRefreshToken(refreshToken);
  return { userId: session.user_id, organizationId: session.organization_id, branchId: session.branch_id };
};

/** Always succeeds from the caller's point of view; sends a single-use link for active accounts only. */
export const forgotPassword = async (email: string, t: Translate) => {
  const user = await authRepository.findUserByEmail(email);
  if (!user || user.status !== 'active') return;
  // 027: a link is sent only to someone who could sign in (a cancelled clinic's non-Owners get the same neutral answer).
  if (!(await maySignIn(user))) return;
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  const link = `${env.CLIENT_URL.replace(/\/$/, '')}/reset-password?token=${token}`;
  const name = `${user.first_name} ${user.last_name}`;
  const text = [t('mail.reset_greeting', { name }), '', t('mail.reset_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link, '', t('mail.reset_ignore')].join('\n');
  await sendMail({ to: user.email, subject: t('mail.reset_subject'), text });
};

/** 027 (P28): a reset link sent on a support administrator's request. No per-address limit; it goes only to the user's own e-mail. */
export const sendResetLink = async (user: { id: string; email: string; first_name: string; last_name: string }, t: Translate) => {
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  const link = `${env.CLIENT_URL.replace(/\/$/, '')}/reset-password?token=${token}`;
  const text = [t('mail.reset_greeting', { name: `${user.first_name} ${user.last_name}` }), '', t('mail.reset_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link, '', t('mail.reset_ignore')].join('\n');
  await sendMail({ to: user.email, subject: t('mail.reset_subject'), text });
};

/** 027 (P28): lifts a sign-in lock and the failure count. */
export const unlock = (userId: string): Promise<unknown> => authRepository.clearLoginFailures(userId);

/**
 * 027 (MVP v1.22 §25 P15): the welcome mail of a clinic created from the console — a single-use set-password link in the
 * clinic's language. No password travels anywhere; the same reset-token flow signs the Owner in afterwards.
 */
export const sendSetPasswordLink = async (user: { id: string; email: string; first_name: string; last_name: string }, t: Translate) => {
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  const link = `${env.CLIENT_URL.replace(/\/$/, '')}/reset-password?token=${token}`;
  const text = [t('mail.welcome_greeting', { name: `${user.first_name} ${user.last_name}` }), '', t('mail.welcome_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link].join('\n');
  await sendMail({ to: user.email, subject: t('mail.welcome_subject'), text });
};

const maySignIn = (user: { id: string; organization_id: string }): Promise<boolean> =>
  runAsOrganization(user.organization_id, async () => {
    const status = await statusOf(user.organization_id);
    if (status !== 'cancelled') return true;
    return canSignIn(status, (await permissionService.rolesOfUser(user.id)).includes('owner'));
  });

export interface ResetMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Single-use link: sets the password, signs every device out, and (active accounts) opens a fresh session (015 R4). */
export const resetPassword = async (token: string, newPassword: string, ctx: SessionContext, meta: ResetMeta) => {
  const userId = await authRepository.consumeResetToken(token);
  if (!userId) throw new AppError(400, 'errors.invalid_reset_token');
  const resetUser = await authRepository.findUserById(userId);
  if (!resetUser || !(await maySignIn(resetUser))) throw new AppError(400, 'errors.invalid_reset_token');
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  await authRepository.updatePasswordById(userId, password_hash);
  // A password change signs every device out (FR-006/FR-005) and lifts any lockout.
  await Promise.all([revokeUser(userId), authRepository.clearLoginFailures(userId)]);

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

/** FR-005a: the signed-in user changes their own password — keeps the caller's session, ends every other one. */
export const changePassword = async (
  actor: { id: string; email: string; branch_id: string; organization_id: string },
  currentPassword: string,
  newPassword: string,
  ctx: SessionContext,
  meta: ResetMeta
) => {
  const user = await authRepository.findUserById(actor.id);
  if (!user) throw new AppError(401, 'errors.unauthorized');
  const matches = await bcrypt.compare(currentPassword, user.password_hash);
  if (!matches) {
    const failures = await authRepository.recordLoginFailure(user.id);
    if (failures >= env.LOGIN_MAX_FAILURES) await authRepository.lockAccount(user.id);
    throw new AppError(400, 'errors.current_password_wrong', [{ field: 'current_password', key: 'errors.current_password_wrong' }]);
  }
  if (await bcrypt.compare(newPassword, user.password_hash)) {
    throw new AppError(422, 'validation.password_weak', [{ field: 'new_password', key: 'validation.password_weak' }]);
  }
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  await authRepository.updatePasswordById(user.id, password_hash);
  // Ends every *other* session; the caller gets a fresh pair below so their own session continues.
  await authRepository.revokeAllRefreshTokens(user.id);
  await authRepository.markRevokedBefore(user.id);
  await authRepository.clearLoginFailures(user.id);

  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    entity_type: 'user',
    entity_id: actor.id,
    action: 'update',
    description: auditService.describe('update', 'user', actor.id),
    changes: { password_changed: { before: null, after: true } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

  const refreshed = await authRepository.findUserById(actor.id);
  return openSession(refreshed!, ctx);
};

/** Kept for scripts/tests that reset a known account directly. */
export const resetUserPassword = async (email: string, newPassword: string) => {
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  await authRepository.updatePasswordByEmail(email, password_hash);
};
