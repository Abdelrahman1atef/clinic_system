import type Redis from 'ioredis';
import { releaseWindow } from '../../shared/rate-limit';
import {
  GraceRecord, hashToken, IDLE_KEY, LOGIN_FAIL_KEY, LOGIN_LOCK_KEY, LOGIN_LOCK_SECONDS, REFRESH_GRACE_KEY, REFRESH_GRACE_SECONDS,
  REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REFRESH_USED_KEY, REFRESH_USER_KEY, RESET_KEY, RESET_TOKEN_TTL_SECONDS, refreshRecordTtlSeconds, sessionLimits,
  REVOKED_BEFORE_KEY, ACCESS_TOKEN_TTL_SECONDS, type RefreshSession,
} from './auth.constants';
import type { SessionStore } from './session-store';

/**
 * The hosted profile's session store: the Redis calls that used to live in `auth.repository.ts`, moved here unchanged so the same seam can hold the Postgres one.
 *
 * Nothing in this file changed behaviour; it is the same keys, the same Lua script, the same TTLs. The only structural difference is that the client is fetched
 * lazily, so importing the auth module does not open a Redis connection by itself.
 */

/**
 * Reads and deletes the session for this token and, in the same atomic step, marks the token as rotated (grace) and spent (reuse detection): a second caller
 * gets null and already finds the grace record. Final walk 2026-10-23: the marks used to be written only after the new session was opened, so a refresh arriving
 * in those few milliseconds (two tabs restoring at once) found neither and was refused.
 */
/** Extends the idle marker by the window it carries, in one step: a read followed by an EXPIRE could extend the wrong one. */
const TOUCH_IDLE = `
local window = redis.call('GET', KEYS[1])
if not window then return 0 end
redis.call('EXPIRE', KEYS[1], tonumber(window))
return 1
`;

const CONSUME_AND_MARK = `
local raw = redis.call('GETDEL', KEYS[1])
if not raw then return false end
local session = cjson.decode(raw)
local userId = session.user_id
redis.call('SET', KEYS[2], cjson.encode({ user_id = userId, sid = session.sid, started_ms = session.started_ms, at = tonumber(ARGV[3]) }), 'EX', tonumber(ARGV[1]))
redis.call('SET', KEYS[3], userId, 'EX', tonumber(ARGV[2]))
return raw`;

const redisSessionStore = (): SessionStore => {
  let client: Redis | null = null;
  const redis = (): Redis => {
    if (!client) {
      // Imported here rather than at module load: `config/redis.ts` constructs the client on import.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      client = (require('../../config/redis') as { default: Redis }).default;
    }
    return client;
  };

  return {
    kind: 'redis',

    async saveRefreshToken(token, session, armIdle) {
      const hash = hashToken(token);
      // A remembered session keeps its record - and its idle marker - for the long pair; an ordinary one for today's. The record
      // never outlives the absolute cap: a remembered session twenty days old stores ten days, not thirty.
      const limits = sessionLimits(session.remembered);
      const recordTtl = refreshRecordTtlSeconds(session);
      const write = redis()
        .multi()
        .set(REFRESH_KEY(hash), JSON.stringify(session), 'EX', recordTtl)
        .sadd(REFRESH_USER_KEY(session.user_id), hash)
        .expire(REFRESH_USER_KEY(session.user_id), recordTtl);
      // The marker's value is the window it lives by, so a real request extends it by the session's own idle limit.
      if (armIdle && session.sid) write.set(IDLE_KEY(session.sid), String(limits.idle), 'EX', limits.idle);
      await write.exec();
    },

    async consumeRefreshToken(token) {
      const hash = hashToken(token);
      const raw = (await redis().eval(
        CONSUME_AND_MARK, 3, REFRESH_KEY(hash), REFRESH_GRACE_KEY(hash), REFRESH_USED_KEY(hash),
        String(REFRESH_GRACE_SECONDS), String(REFRESH_TOKEN_TTL_SECONDS), String(Date.now()),
      )) as string | null;
      if (!raw) return null;
      const session = JSON.parse(raw) as RefreshSession;
      await redis().srem(REFRESH_USER_KEY(session.user_id), hash);
      return session;
    },

    async findGrace(token) {
      const raw = await redis().get(REFRESH_GRACE_KEY(hashToken(token)));
      return raw ? (JSON.parse(raw) as GraceRecord) : null;
    },

    findUsedBy: (token) => redis().get(REFRESH_USED_KEY(hashToken(token))),

    async revokeRefreshToken(token) {
      const hash = hashToken(token);
      const raw = await redis().getdel(REFRESH_KEY(hash));
      if (raw) {
        const session = JSON.parse(raw) as RefreshSession;
        await redis().srem(REFRESH_USER_KEY(session.user_id), hash);
      }
      return raw !== null;
    },

    async peekRefreshToken(token) {
      const raw = await redis().get(REFRESH_KEY(hashToken(token)));
      return raw ? (JSON.parse(raw) as RefreshSession) : null;
    },

    async revokeAllRefreshTokens(userId) {
      const hashes = await redis().smembers(REFRESH_USER_KEY(userId));
      if (hashes.length === 0) return 0;
      await redis().del([...hashes.map(REFRESH_KEY), REFRESH_USER_KEY(userId)]);
      return hashes.length;
    },

    countRefreshTokens: (userId) => redis().scard(REFRESH_USER_KEY(userId)),

    // SEC-05: counts a real request as activity; false when the marker had already expired (the session is idle).
    touchIdle: async (sid) => (await redis().eval(TOUCH_IDLE, 1, IDLE_KEY(sid))) === 1,
    hasIdle: async (sid) => (await redis().exists(IDLE_KEY(sid))) === 1,
    endIdle: async (sid) => {
      await redis().del(IDLE_KEY(sid));
    },

    markRevokedBefore: async (userId) => {
      await redis().set(REVOKED_BEFORE_KEY(userId), Date.now(), 'EX', ACCESS_TOKEN_TTL_SECONDS);
    },

    async revokedBefore(userId) {
      const raw = await redis().get(REVOKED_BEFORE_KEY(userId));
      return raw ? Number(raw) : null;
    },

    // AUD-22: sign-in takes this *before* checking a password or code (an attempt slot), so parallel guesses past the limit are refused unchecked; a right guess
    // gives the slot back with `releaseLoginAttempt`.
    async recordLoginFailure(userId) {
      const count = await redis().incr(LOGIN_FAIL_KEY(userId));
      await redis().expire(LOGIN_FAIL_KEY(userId), LOGIN_LOCK_SECONDS);
      return count;
    },

    releaseLoginAttempt: (userId) => releaseWindow(LOGIN_FAIL_KEY(userId)),

    lockAccount: async (userId) => {
      await redis().set(LOGIN_LOCK_KEY(userId), '1', 'EX', LOGIN_LOCK_SECONDS);
    },

    async lockRemainingSeconds(userId) {
      const ttl = await redis().ttl(LOGIN_LOCK_KEY(userId));
      return ttl > 0 ? ttl : 0;
    },

    clearLoginFailures: async (userId) => {
      await redis().del(LOGIN_FAIL_KEY(userId), LOGIN_LOCK_KEY(userId));
    },

    saveResetToken: async (token, userId) => {
      await redis().set(RESET_KEY(hashToken(token)), userId, 'EX', RESET_TOKEN_TTL_SECONDS);
    },

    consumeResetToken: (token) => redis().getdel(RESET_KEY(hashToken(token))),

    // Redis expires its own keys, so there is nothing to sweep and nothing to answer.
    sweepExpired: async () => 0,
    ready: async () => (await redis().ping()) === 'PONG',
  };
};

export { redisSessionStore };
