import redis from '../../config/redis';
import {
  deleteChallenge as sharedDelete, findChallenge as sharedFind, storeChallenge, updateChallenge as sharedUpdate,
} from '../../shared/challenge';
import {
  BASE_LOCK_SECONDS, CHALLENGE_TTL_SECONDS, FAIL_KEY, IDLE_KEY, IDLE_TTL_SECONDS, INVITE_KEY, INVITE_TTL_SECONDS, LOCK_KEY,
  LOCK_LEVEL_KEY, MAX_LOCK_SECONDS, REFRESH_ADMIN_KEY, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REVOKED_BEFORE_KEY, STEP_UP_KEY,
  STEP_UP_TTL_SECONDS, ACCESS_TOKEN_TTL_SECONDS, hashToken, type Challenge, type PlatformSession,
} from './platform-auth.constants';

/**
 * 027 (research R5): the platform realm's Redis state — sessions, idle and step-up markers, attempt counters, challenges
 * and invitations. This module never touches Prisma (administrators are read through `platform-admin`).
 */

// ---- challenges (between the password and the code) --------------------------------------------------------------
// 028: the store itself lives in `shared/challenge.ts` (the clinic sign-in uses it too); the platform keeps its
// namespace, so the Redis keys are unchanged.

const NAMESPACE = 'platform';

export const saveChallenge = (token: string, challenge: Challenge) => storeChallenge(NAMESPACE, token, challenge, CHALLENGE_TTL_SECONDS);

export const findChallenge = (token: string): Promise<Challenge | null> => sharedFind<Challenge>(NAMESPACE, token);

/** Keeps the remaining lifetime when the challenge is updated (e.g. the generated secret is stored on it). */
export const updateChallenge = (token: string, challenge: Challenge): Promise<void> => sharedUpdate(NAMESPACE, token, challenge);

export const deleteChallenge = (token: string) => sharedDelete(NAMESPACE, token);

// ---- sessions ------------------------------------------------------------------------------------------------------

/**
 * Audit 2026-10-19 (A11a-1, §25 P1): `armIdle` = false for a refresh rotation — the console refreshes its token on its own
 * every few minutes while the tab is open, and re-arming the idle marker there kept an unattended session alive for the
 * whole refresh lifetime. Only a sign-in and a real request (`touchIdle`) count as activity.
 */
export const saveSession = async (refreshToken: string, session: PlatformSession, armIdle = true) => {
  const hash = hashToken(refreshToken);
  const write = redis
    .multi()
    .set(REFRESH_KEY(hash), JSON.stringify(session), 'EX', REFRESH_TOKEN_TTL_SECONDS)
    .sadd(REFRESH_ADMIN_KEY(session.admin_id), hash)
    .expire(REFRESH_ADMIN_KEY(session.admin_id), REFRESH_TOKEN_TTL_SECONDS);
  if (armIdle) write.set(IDLE_KEY(session.sid), '1', 'EX', IDLE_TTL_SECONDS);
  await write.exec();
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

/** Locks the account now (15 minutes, doubling per further lock up to 24 hours) and resets the counter; a lock already running is kept as it is. */
const LOCK_NOW_SCRIPT = `
local running = redis.call('TTL', KEYS[1])
if running > 0 then return running end
local level = redis.call('INCR', KEYS[2]) - 1
redis.call('EXPIRE', KEYS[2], 604800)
local seconds = math.min(tonumber(ARGV[2]), tonumber(ARGV[1]) * 2 ^ level)
redis.call('SET', KEYS[1], '1', 'EX', seconds)
redis.call('DEL', KEYS[3])
return seconds
`;

/** Reserve an attempt and enforce an existing/new lock atomically, so a burst cannot restart the counter after lockNow clears it. */
const RESERVE_ATTEMPT_SCRIPT = `
local running = redis.call('TTL', KEYS[1])
if running > 0 then return {0, running} end
local attempt = redis.call('INCR', KEYS[3])
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[3]))
if attempt <= tonumber(ARGV[1]) then return {attempt, 0} end
local level = redis.call('INCR', KEYS[2]) - 1
redis.call('EXPIRE', KEYS[2], 604800)
local seconds = math.min(tonumber(ARGV[2]), tonumber(ARGV[4]) * 2 ^ level)
redis.call('SET', KEYS[1], '1', 'EX', seconds)
redis.call('DEL', KEYS[3])
return {attempt, seconds}
`;

/**
 * One Redis script, so a burst of parallel attempts past the limit takes ONE lock step: the first sees no lock and sets it (and raises the level once),
 * every other returns the running lock's time (billing-lane review of C2-06: separate ttl / incr / set calls stacked the level under a burst).
 */
const lockNow = async (adminId: string): Promise<number> =>
  Number(await redis.eval(LOCK_NOW_SCRIPT, 3, LOCK_KEY(adminId), LOCK_LEVEL_KEY(adminId), FAIL_KEY(adminId), BASE_LOCK_SECONDS, MAX_LOCK_SECONDS));

/** Counts a failure; at `max` the account locks for 15 minutes, doubling per further lock up to 24 hours. */
export const recordFailure = async (adminId: string, max: number): Promise<{ failures: number; lockedForSeconds: number }> => {
  const failures = await redis.incr(FAIL_KEY(adminId));
  await redis.expire(FAIL_KEY(adminId), MAX_LOCK_SECONDS);
  if (failures < max) return { failures, lockedForSeconds: 0 };
  return { failures, lockedForSeconds: await lockNow(adminId) };
};

/**
 * C2-06: counts a password attempt BEFORE the password is compared (check-then-act let any number of parallel guesses pass the lock check before the
 * first failure was written). Only the first `max` attempts of a window reach the comparison; one past it locks the account and is refused.
 */
export const reserveAttempt = async (adminId: string, max: number): Promise<{ attempt: number; lockedForSeconds: number }> => {
  const result = (await redis.eval(
    RESERVE_ATTEMPT_SCRIPT,
    3,
    LOCK_KEY(adminId),
    LOCK_LEVEL_KEY(adminId),
    FAIL_KEY(adminId),
    max,
    MAX_LOCK_SECONDS,
    MAX_LOCK_SECONDS,
    BASE_LOCK_SECONDS
  )) as [number | string, number | string];
  return { attempt: Number(result[0]), lockedForSeconds: Number(result[1]) };
};

/** A reserved attempt whose password was right is given back (a correct password is not a failure). */
export const releaseAttempt = async (adminId: string): Promise<void> => {
  if ((await redis.decr(FAIL_KEY(adminId))) <= 0) await redis.del(FAIL_KEY(adminId));
};

/** A reserved attempt whose password was wrong stays counted; the attempt that reaches `max` locks the account. */
export const settleFailure = async (adminId: string, attempt: number, max: number): Promise<number> => (attempt >= max ? lockNow(adminId) : 0);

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
