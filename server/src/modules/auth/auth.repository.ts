import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';
import redis from '../../config/redis';
import { releaseWindow } from '../../shared/rate-limit';
import {
  GraceRecord, hashToken, LOGIN_FAIL_KEY, LOGIN_LOCK_KEY, LOGIN_LOCK_SECONDS, REFRESH_GRACE_KEY, REFRESH_GRACE_SECONDS,
  REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REFRESH_USED_KEY, REFRESH_USER_KEY, RESET_KEY, RESET_TOKEN_TTL_SECONDS,
  REVOKED_BEFORE_KEY, ACCESS_TOKEN_TTL_SECONDS, type RefreshSession,
} from './auth.constants';

// ---- PostgreSQL ------------------------------------------------------------------------------

// 028: sign-in, refresh and reset look a user up before any organisation is known — the audited bypass client
// (tests/architecture/bypass-usage.test.ts allow-lists this file). The caller continues inside `runAsOrganization`.
/** MVP v1.29 §6 rule 26 (audit AUD-04): e-mail is matched without regard to case (rows written before the rule may carry capitals). */
export const findUserByEmail = (email: string) =>
  bypassDb.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } }, orderBy: { created_at: 'asc' } });

export const findUserById = (id: string) => bypassDb.user.findUnique({ where: { id } });

/** 021 US17: what the top bar shows without a logo — the organisation's name (any member, no Organization Read). */
export const findOrganizationBrief = (id: string) =>
  prisma.organization.findUnique({ where: { id }, select: { id: true, name: true, name_ar: true, voice_dictation_enabled: true, mfa_required_for_all: true, currency: true, tax_id: true, trial_ends_at: true, status_cause: true, plan: { select: { id: true, code: true, name: true, name_ar: true } } } });

/** 021 US16: the user's default room as *My card* names it (any member reads their own). */
export const findRoomBrief = (id: string) => prisma.room.findUnique({ where: { id }, select: { id: true, name: true } });

export const updateLastLogin =(id: string) => bypassDb.user.update({ where: { id }, data: { last_login_at: new Date() } });

export const updatePasswordByEmail = (email: string, password_hash: string) =>
  bypassDb.user.update({ where: { email }, data: { password_hash } });

export const updatePasswordById = (id: string, password_hash: string) => bypassDb.user.update({ where: { id }, data: { password_hash } });

// ---- Redis: refresh tokens (026 R3: keyed by sha256(token), grace + reuse detection) ----------

/** Stores the new refresh token (hashed key) and registers its hash in the user's set. */
export const saveRefreshToken = async (token: string, session: RefreshSession) => {
  const hash = hashToken(token);
  await redis
    .multi()
    .set(REFRESH_KEY(hash), JSON.stringify(session), 'EX', REFRESH_TOKEN_TTL_SECONDS)
    .sadd(REFRESH_USER_KEY(session.user_id), hash)
    .expire(REFRESH_USER_KEY(session.user_id), REFRESH_TOKEN_TTL_SECONDS)
    .exec();
};

/** Atomically reads and deletes the session for this token (rotation): a second caller gets null. */
export const consumeRefreshToken = async (token: string): Promise<RefreshSession | null> => {
  const hash = hashToken(token);
  const raw = await redis.getdel(REFRESH_KEY(hash));
  if (!raw) return null;
  const session = JSON.parse(raw) as RefreshSession;
  await redis.srem(REFRESH_USER_KEY(session.user_id), hash);
  return session;
};

/** After a successful rotation: marks the just-consumed token's hash as rotated (grace) and spent (reuse detection). */
export const markRotated = async (oldToken: string, userId: string): Promise<void> => {
  const hash = hashToken(oldToken);
  const grace: GraceRecord = { user_id: userId };
  await redis
    .multi()
    .set(REFRESH_GRACE_KEY(hash), JSON.stringify(grace), 'EX', REFRESH_GRACE_SECONDS)
    .set(REFRESH_USED_KEY(hash), userId, 'EX', REFRESH_TOKEN_TTL_SECONDS)
    .exec();
};

/** The grace record for a token presented again within the rotation window, or `null`. */
export const findGrace = async (token: string): Promise<GraceRecord | null> => {
  const raw = await redis.get(REFRESH_GRACE_KEY(hashToken(token)));
  return raw ? (JSON.parse(raw) as GraceRecord) : null;
};

/** The user id a spent (rotated, grace expired) token belonged to — reuse detection — or `null`. */
export const findUsedBy = (token: string): Promise<string | null> => redis.get(REFRESH_USED_KEY(hashToken(token)));

export const revokeRefreshToken = async (token: string) => {
  const hash = hashToken(token);
  const raw = await redis.getdel(REFRESH_KEY(hash));
  if (raw) {
    const session = JSON.parse(raw) as RefreshSession;
    await redis.srem(REFRESH_USER_KEY(session.user_id), hash);
  }
  return raw !== null;
};

/** Reads (without consuming) the session of a cookie token — used by logout, which must not rotate it. */
export const peekRefreshToken = async (token: string): Promise<RefreshSession | null> => {
  const raw = await redis.get(REFRESH_KEY(hashToken(token)));
  return raw ? (JSON.parse(raw) as RefreshSession) : null;
};

export const revokeAllRefreshTokens = async (userId: string) => {
  const hashes = await redis.smembers(REFRESH_USER_KEY(userId));
  if (hashes.length === 0) return 0;
  await redis.del([...hashes.map(REFRESH_KEY), REFRESH_USER_KEY(userId)]);
  return hashes.length;
};

export const countRefreshTokens = (userId: string) => redis.scard(REFRESH_USER_KEY(userId));

// ---- Redis: immediate access-token revocation (026 R6) ----------------------------------------

/** Every access token issued before this moment is refused on its next use. */
export const markRevokedBefore = (userId: string): Promise<unknown> =>
  redis.set(REVOKED_BEFORE_KEY(userId), Date.now(), 'EX', ACCESS_TOKEN_TTL_SECONDS);

/** The epoch-ms set by `markRevokedBefore`, or `null` when nothing has revoked this user's tokens recently. */
export const revokedBefore = async (userId: string): Promise<number | null> => {
  const raw = await redis.get(REVOKED_BEFORE_KEY(userId));
  return raw ? Number(raw) : null;
};

// ---- Redis: lockout (spec §6 rule 8) ---------------------------------------------------------

/**
 * Increments the failure counter (window = lock duration) and returns the new count. Audit 2026-10-19 (AUD-22): sign-in
 * takes this *before* checking a password or code (an attempt slot), so parallel guesses past the limit are refused
 * unchecked; a right guess gives the slot back with `releaseLoginAttempt`.
 */
export const recordLoginFailure = async (userId: string): Promise<number> => {
  const count = await redis.incr(LOGIN_FAIL_KEY(userId));
  await redis.expire(LOGIN_FAIL_KEY(userId), LOGIN_LOCK_SECONDS);
  return count;
};

export const releaseLoginAttempt = (userId: string): Promise<void> => releaseWindow(LOGIN_FAIL_KEY(userId));

export const lockAccount = (userId: string) => redis.set(LOGIN_LOCK_KEY(userId), '1', 'EX', LOGIN_LOCK_SECONDS);

/** Remaining lock time in seconds, or 0 when not locked. */
export const lockRemainingSeconds = async (userId: string): Promise<number> => {
  const ttl = await redis.ttl(LOGIN_LOCK_KEY(userId));
  return ttl > 0 ? ttl : 0;
};

export const clearLoginFailures = (userId: string) => redis.del(LOGIN_FAIL_KEY(userId), LOGIN_LOCK_KEY(userId));

// ---- Redis: password reset (026 R3: hashed, like refresh tokens) ------------------------------

export const saveResetToken = (token: string, userId: string) => redis.set(RESET_KEY(hashToken(token)), userId, 'EX', RESET_TOKEN_TTL_SECONDS);

/** Single use: read and delete in one step. */
export const consumeResetToken = (token: string) => redis.getdel(RESET_KEY(hashToken(token)));

// ---- master-key rotation (027 P3) ----------------------------------------------------------------------------------

/**
 * Audit 2026-10-19 (A11a-5): staff second-factor secrets are sealed with the platform master key too — the rotation tool
 * re-wraps them with the channel credentials and operator secrets (all clinics, through the bypass client).
 */
export const findAllSealedFactors = () =>
  bypassDb.user.findMany({ where: { totp_secret: { not: Prisma.DbNull } }, select: { id: true, totp_secret: true } });

export const saveSealedFactor = (id: string, totp_secret: Prisma.InputJsonValue) => bypassDb.user.update({ where: { id }, data: { totp_secret }, select: { id: true } });
