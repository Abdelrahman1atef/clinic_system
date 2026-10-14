import redis from '../../config/redis';
import {
  BASE_LOCK_SECONDS, CHALLENGE_KEY, CHALLENGE_TTL_SECONDS, FAIL_KEY, IDLE_KEY, IDLE_TTL_SECONDS, INVITE_KEY, INVITE_TTL_SECONDS, LOCK_KEY,
  LOCK_LEVEL_KEY, MAX_LOCK_SECONDS, REFRESH_ADMIN_KEY, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REVOKED_BEFORE_KEY, STEP_UP_KEY,
  STEP_UP_TTL_SECONDS, ACCESS_TOKEN_TTL_SECONDS, hashToken, type Challenge, type PlatformSession,
} from './platform-auth.constants';

/**
 * 027 (research R5): the platform realm's Redis state — sessions, idle and step-up markers, attempt counters, challenges
 * and invitations. This module never touches Prisma (administrators are read through `platform-admin`).
 */

// ---- challenges (between the password and the code) --------------------------------------------------------------

export const saveChallenge = (token: string, challenge: Challenge) =>
  redis.set(CHALLENGE_KEY(hashToken(token)), JSON.stringify(challenge), 'EX', CHALLENGE_TTL_SECONDS);

export const findChallenge = async (token: string): Promise<Challenge | null> => {
  const raw = await redis.get(CHALLENGE_KEY(hashToken(token)));
  return raw ? (JSON.parse(raw) as Challenge) : null;
};

/** Keeps the remaining lifetime when the challenge is updated (e.g. the generated secret is stored on it). */
export const updateChallenge = async (token: string, challenge: Challenge): Promise<void> => {
  const key = CHALLENGE_KEY(hashToken(token));
  const ttl = await redis.ttl(key);
  if (ttl > 0) await redis.set(key, JSON.stringify(challenge), 'EX', ttl);
};

export const deleteChallenge = (token: string) => redis.del(CHALLENGE_KEY(hashToken(token)));

// ---- sessions ------------------------------------------------------------------------------------------------------

export const saveSession = async (refreshToken: string, session: PlatformSession) => {
  const hash = hashToken(refreshToken);
  await redis
    .multi()
    .set(REFRESH_KEY(hash), JSON.stringify(session), 'EX', REFRESH_TOKEN_TTL_SECONDS)
    .sadd(REFRESH_ADMIN_KEY(session.admin_id), hash)
    .expire(REFRESH_ADMIN_KEY(session.admin_id), REFRESH_TOKEN_TTL_SECONDS)
    .set(IDLE_KEY(session.sid), '1', 'EX', IDLE_TTL_SECONDS)
    .exec();
};

/** Atomically reads and deletes the session of this refresh token (rotation): a second caller gets null. */
export const consumeSession = async (refreshToken: string): Promise<PlatformSession | null> => {
  const hash = hashToken(refreshToken);
  const raw = await redis.getdel(REFRESH_KEY(hash));
  if (!raw) return null;
  const session = JSON.parse(raw) as PlatformSession;
  await redis.srem(REFRESH_ADMIN_KEY(session.admin_id), hash);
  return session;
};

export const peekSession = async (refreshToken: string): Promise<PlatformSession | null> => {
  const raw = await redis.get(REFRESH_KEY(hashToken(refreshToken)));
  return raw ? (JSON.parse(raw) as PlatformSession) : null;
};

export const endSession = (sid: string) => redis.del(IDLE_KEY(sid), STEP_UP_KEY(sid));

/** Revokes every refresh token of an administrator, optionally keeping one session (`exceptSid`). Returns how many. */
export const revokeAdminSessions = async (adminId: string, exceptSid?: string): Promise<number> => {
  const hashes = await redis.smembers(REFRESH_ADMIN_KEY(adminId));
  let revoked = 0;
  for (const hash of hashes) {
    const raw = await redis.get(REFRESH_KEY(hash));
    if (!raw) {
      await redis.srem(REFRESH_ADMIN_KEY(adminId), hash);
      continue;
    }
    const session = JSON.parse(raw) as PlatformSession;
    if (exceptSid && session.sid === exceptSid) continue;
    await redis.multi().del(REFRESH_KEY(hash)).srem(REFRESH_ADMIN_KEY(adminId), hash).del(IDLE_KEY(session.sid), STEP_UP_KEY(session.sid)).exec();
    revoked += 1;
  }
  return revoked;
};

/** Every access token issued before now is refused on its next use (deactivation, factor reset). */
export const markRevokedBefore = (adminId: string) => redis.set(REVOKED_BEFORE_KEY(adminId), Date.now(), 'EX', ACCESS_TOKEN_TTL_SECONDS);

export const revokedBefore = async (adminId: string): Promise<number | null> => {
  const raw = await redis.get(REVOKED_BEFORE_KEY(adminId));
  return raw ? Number(raw) : null;
};

// ---- idle and step-up ------------------------------------------------------------------------------------------------

/** Touches the idle marker; false when it had already expired (the session is idle). */
export const touchIdle = async (sid: string): Promise<boolean> => (await redis.expire(IDLE_KEY(sid), IDLE_TTL_SECONDS)) === 1;

export const hasIdle = async (sid: string): Promise<boolean> => (await redis.exists(IDLE_KEY(sid))) === 1;

export const setIdle = (sid: string) => redis.set(IDLE_KEY(sid), '1', 'EX', IDLE_TTL_SECONDS);

export const grantStepUp = (sid: string) => redis.set(STEP_UP_KEY(sid), '1', 'EX', STEP_UP_TTL_SECONDS);

export const hasStepUp = async (sid: string): Promise<boolean> => (await redis.exists(STEP_UP_KEY(sid))) === 1;

// ---- attempts: one counter shared by password, code and recovery code ---------------------------------------------

/** Counts a failure; at `max` the account locks for 15 minutes, doubling per further lock up to 24 hours. */
export const recordFailure = async (adminId: string, max: number): Promise<{ failures: number; lockedForSeconds: number }> => {
  const failures = await redis.incr(FAIL_KEY(adminId));
  await redis.expire(FAIL_KEY(adminId), MAX_LOCK_SECONDS);
  if (failures < max) return { failures, lockedForSeconds: 0 };
  const level = (await redis.incr(LOCK_LEVEL_KEY(adminId))) - 1;
  await redis.expire(LOCK_LEVEL_KEY(adminId), 7 * 24 * 60 * 60);
  const seconds = Math.min(MAX_LOCK_SECONDS, BASE_LOCK_SECONDS * 2 ** level);
  await redis.multi().set(LOCK_KEY(adminId), '1', 'EX', seconds).del(FAIL_KEY(adminId)).exec();
  return { failures, lockedForSeconds: seconds };
};

export const lockRemainingSeconds = async (adminId: string): Promise<number> => {
  const ttl = await redis.ttl(LOCK_KEY(adminId));
  return ttl > 0 ? ttl : 0;
};

/** A successful full sign-in clears the counter and the lock escalation. */
export const clearFailures = (adminId: string) => redis.del(FAIL_KEY(adminId), LOCK_KEY(adminId), LOCK_LEVEL_KEY(adminId));

// ---- invitations ----------------------------------------------------------------------------------------------------

export const saveInvite = (token: string, adminId: string) => redis.set(INVITE_KEY(hashToken(token)), adminId, 'EX', INVITE_TTL_SECONDS);

/** Single use: read and delete in one step. */
export const consumeInvite = (token: string) => redis.getdel(INVITE_KEY(hashToken(token)));
