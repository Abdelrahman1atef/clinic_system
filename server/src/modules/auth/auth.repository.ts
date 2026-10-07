import prisma from '../../config/db';
import redis from '../../config/redis';
import {
  LOGIN_FAIL_KEY, LOGIN_LOCK_KEY, LOGIN_LOCK_SECONDS, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REFRESH_USER_KEY, RESET_KEY,
  RESET_TOKEN_TTL_SECONDS, type RefreshSession,
} from './auth.constants';

// ---- PostgreSQL ------------------------------------------------------------------------------

export const findUserByEmail = (email: string) => prisma.user.findUnique({ where: { email } });

export const findUserById = (id: string) => prisma.user.findUnique({ where: { id } });

/** 021 US17: what the top bar shows without a logo — the organisation's name (any member, no Organization Read). */
export const findOrganizationBrief = (id: string) =>
  prisma.organization.findUnique({ where: { id }, select: { id: true, name: true, name_ar: true, voice_dictation_enabled: true, currency: true, tax_id: true } });

/** 021 US16: the user's default room as *My card* names it (any member reads their own). */
export const findRoomBrief = (id: string) => prisma.room.findUnique({ where: { id }, select: { id: true, name: true } });

export const updateLastLogin =(id: string) => prisma.user.update({ where: { id }, data: { last_login_at: new Date() } });

export const updatePasswordByEmail = (email: string, password_hash: string) =>
  prisma.user.update({ where: { email }, data: { password_hash } });

export const updatePasswordById = (id: string, password_hash: string) => prisma.user.update({ where: { id }, data: { password_hash } });

// ---- Redis: refresh tokens (spec §6 "Store refresh token in Redis") ---------------------------

export const saveRefreshToken = async (token: string, session: RefreshSession) => {
  await redis
    .multi()
    .set(REFRESH_KEY(token), JSON.stringify(session), 'EX', REFRESH_TOKEN_TTL_SECONDS)
    .sadd(REFRESH_USER_KEY(session.user_id), token)
    .expire(REFRESH_USER_KEY(session.user_id), REFRESH_TOKEN_TTL_SECONDS)
    .exec();
};

/** Atomically reads and deletes the token (rotation): a second caller gets null. */
export const consumeRefreshToken = async (token: string): Promise<RefreshSession | null> => {
  const raw = await redis.getdel(REFRESH_KEY(token));
  if (!raw) return null;
  const session = JSON.parse(raw) as RefreshSession;
  await redis.srem(REFRESH_USER_KEY(session.user_id), token);
  return session;
};

export const revokeRefreshToken = async (token: string) => {
  const raw = await redis.getdel(REFRESH_KEY(token));
  if (raw) {
    const session = JSON.parse(raw) as RefreshSession;
    await redis.srem(REFRESH_USER_KEY(session.user_id), token);
  }
  return raw !== null;
};

export const revokeAllRefreshTokens = async (userId: string) => {
  const tokens = await redis.smembers(REFRESH_USER_KEY(userId));
  if (tokens.length === 0) return 0;
  await redis.del([...tokens.map(REFRESH_KEY), REFRESH_USER_KEY(userId)]);
  return tokens.length;
};

export const countRefreshTokens = (userId: string) => redis.scard(REFRESH_USER_KEY(userId));

// ---- Redis: lockout (spec §6 rule 8) ---------------------------------------------------------

/** Increments the failure counter (window = lock duration) and returns the new count. */
export const recordLoginFailure = async (userId: string): Promise<number> => {
  const count = await redis.incr(LOGIN_FAIL_KEY(userId));
  await redis.expire(LOGIN_FAIL_KEY(userId), LOGIN_LOCK_SECONDS);
  return count;
};

export const lockAccount = (userId: string) => redis.set(LOGIN_LOCK_KEY(userId), '1', 'EX', LOGIN_LOCK_SECONDS);

/** Remaining lock time in seconds, or 0 when not locked. */
export const lockRemainingSeconds = async (userId: string): Promise<number> => {
  const ttl = await redis.ttl(LOGIN_LOCK_KEY(userId));
  return ttl > 0 ? ttl : 0;
};

export const clearLoginFailures = (userId: string) => redis.del(LOGIN_FAIL_KEY(userId), LOGIN_LOCK_KEY(userId));

// ---- Redis: password reset ---------------------------------------------------------------------

export const saveResetToken = (token: string, userId: string) => redis.set(RESET_KEY(token), userId, 'EX', RESET_TOKEN_TTL_SECONDS);

/** Single use: read and delete in one step. */
export const consumeResetToken = (token: string) => redis.getdel(RESET_KEY(token));
