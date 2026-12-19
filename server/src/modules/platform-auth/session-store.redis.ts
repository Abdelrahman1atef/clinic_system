import redis from '../../config/redis';
import {
  ACCESS_TOKEN_TTL_SECONDS, BASE_LOCK_SECONDS, FAIL_KEY, IDLE_KEY, IDLE_TTL_SECONDS, INVITE_KEY, LOCK_KEY, LOCK_LEVEL_KEY,
  MAX_LOCK_SECONDS, REFRESH_ADMIN_KEY, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REVOKED_BEFORE_KEY, STEP_UP_KEY, STEP_UP_TTL_SECONDS,
  hashToken, type PlatformSession,
} from './platform-auth.constants';
import type { PlatformSessionStore } from './session-store';

/**
 * 079 (#267): the hosted profile's platform state, moved behind the seam **unchanged**.
 *
 * Every line here is the code that lived in `platform-auth.repository.ts` before the seam existed, including the two Lua scripts. The move is the point: a
 * deployment that runs the vendor console keeps exactly the behaviour it has, and the local profile gets the database path next to it without either one
 * growing a branch inside a caller.
 */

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

export const redisPlatformSessions = (): PlatformSessionStore => ({
  kind: 'redis',

  async saveSession(refreshToken, session, armIdle) {
    const hash = hashToken(refreshToken);
    const write = redis
      .multi()
      .set(REFRESH_KEY(hash), JSON.stringify(session), 'EX', REFRESH_TOKEN_TTL_SECONDS)
      .sadd(REFRESH_ADMIN_KEY(session.admin_id), hash)
      .expire(REFRESH_ADMIN_KEY(session.admin_id), REFRESH_TOKEN_TTL_SECONDS);
    if (armIdle) write.set(IDLE_KEY(session.sid), '1', 'EX', IDLE_TTL_SECONDS);
    await write.exec();
  },

  async consumeSession(refreshToken) {
    const hash = hashToken(refreshToken);
    const raw = await redis.getdel(REFRESH_KEY(hash));
    if (!raw) return null;
    const session = JSON.parse(raw) as PlatformSession;
    await redis.srem(REFRESH_ADMIN_KEY(session.admin_id), hash);
    return session;
  },

  async peekSession(refreshToken) {
    const raw = await redis.get(REFRESH_KEY(hashToken(refreshToken)));
    return raw ? (JSON.parse(raw) as PlatformSession) : null;
  },

  endSession: async (sid) => {
    await redis.del(IDLE_KEY(sid), STEP_UP_KEY(sid));
  },

  async revokeAdminSessions(adminId, exceptSid) {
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
  },

  markRevokedBefore: async (adminId) => {
    await redis.set(REVOKED_BEFORE_KEY(adminId), Date.now(), 'EX', ACCESS_TOKEN_TTL_SECONDS);
  },

  async revokedBefore(adminId) {
    const raw = await redis.get(REVOKED_BEFORE_KEY(adminId));
    return raw ? Number(raw) : null;
  },

  touchIdle: async (sid) => (await redis.expire(IDLE_KEY(sid), IDLE_TTL_SECONDS)) === 1,
  hasIdle: async (sid) => (await redis.exists(IDLE_KEY(sid))) === 1,
  setIdle: async (sid) => {
    await redis.set(IDLE_KEY(sid), '1', 'EX', IDLE_TTL_SECONDS);
  },
  grantStepUp: async (sid) => {
    await redis.set(STEP_UP_KEY(sid), '1', 'EX', STEP_UP_TTL_SECONDS);
  },
  hasStepUp: async (sid) => (await redis.exists(STEP_UP_KEY(sid))) === 1,

  async recordFailure(adminId, max) {
    const failures = await redis.incr(FAIL_KEY(adminId));
    await redis.expire(FAIL_KEY(adminId), MAX_LOCK_SECONDS);
    if (failures < max) return { failures, lockedForSeconds: 0 };
    return { failures, lockedForSeconds: await lockNow(adminId) };
  },

  async reserveAttempt(adminId, max) {
    const result = (await redis.eval(
      RESERVE_ATTEMPT_SCRIPT,
      3,
      LOCK_KEY(adminId),
      LOCK_LEVEL_KEY(adminId),
      FAIL_KEY(adminId),
      max,
      MAX_LOCK_SECONDS,
      MAX_LOCK_SECONDS,
      BASE_LOCK_SECONDS,
    )) as [number | string, number | string];
    return { attempt: Number(result[0]), lockedForSeconds: Number(result[1]) };
  },

  async releaseAttempt(adminId) {
    if ((await redis.decr(FAIL_KEY(adminId))) <= 0) await redis.del(FAIL_KEY(adminId));
  },

  settleFailure: async (adminId, attempt, max) => (attempt >= max ? lockNow(adminId) : 0),

  async lockRemainingSeconds(adminId) {
    const ttl = await redis.ttl(LOCK_KEY(adminId));
    return ttl > 0 ? ttl : 0;
  },

  clearFailures: async (adminId) => {
    await redis.del(FAIL_KEY(adminId), LOCK_KEY(adminId), LOCK_LEVEL_KEY(adminId));
  },

  saveInvite: async (token, adminId) => {
    await redis.set(INVITE_KEY(hashToken(token)), adminId, 'EX', 60 * 60);
  },

  consumeInvite: (token) => redis.getdel(INVITE_KEY(hashToken(token))),
});
