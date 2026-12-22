import { Prisma } from '@prisma/client';
import { storeDb } from '../../config/session-store-db';
import {
  ACCESS_TOKEN_TTL_SECONDS, GraceRecord, hashToken, IDLE_KEY, LOGIN_FAIL_KEY, LOGIN_LOCK_KEY, LOGIN_LOCK_SECONDS, REFRESH_GRACE_KEY,
  REFRESH_GRACE_SECONDS, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REFRESH_USED_KEY, RESET_KEY, RESET_TOKEN_TTL_SECONDS,
  REVOKED_BEFORE_KEY, refreshRecordTtlSeconds, sessionLimits, type RefreshSession,
} from './auth.constants';
import type { SessionStore } from './session-store';

/**
 * The local profile's session store: the same seam, kept in the database the clinic already has, so a clinic's own machine needs no second service.
 *
 * It runs on its own connection, `app_session_store` - a role granted `SELECT/INSERT/UPDATE/DELETE` on this table and nothing else. A session is resolved before
 * any clinic is known, so the application role cannot read it at all; the store role can read exactly one table, which is what makes a cross-clinic read through
 * this module impossible by privilege rather than by a validator.
 *
 * Three properties are the whole of this file's correctness, and each is written so that it cannot be lost by a later edit:
 *
 * 1. **`consumeRefreshToken` deletes first, in a transaction.** The `DELETE ... RETURNING` takes the row lock; a second caller blocks on it and then finds
 *    nothing, which *is* reuse detection. A read-then-delete would let two callers both see the row and both be handed a session.
 * 2. **Every read filters `expires_at > now()`.** Expiry is not the sweep's job: a row past its expiry is refused whether or not the sweep has ever run.
 * 3. **`recordLoginFailure` resets the count and the window in one statement.** The Redis path slides its window on every attempt (`INCR` then `EXPIRE`); a
 *    counter that outlived its window would turn a five-minute lockout into a permanent one.
 */
// A duration as SQL, not as a string parameter: `${n} * interval '1 second'` keeps the number parameterised while the interval stays syntax.
const SECONDS = (seconds: number) => Prisma.sql`(${seconds} * interval '1 second')`;

const postgresSessionStore = (): SessionStore => ({
  kind: 'postgres',

  async saveRefreshToken(token, session, armIdle) {
    const hash = hashToken(token);
    // A remembered session keeps its record - and its idle marker - for the long pair; an ordinary one for today's. The record
    // never outlives the absolute cap: a remembered session twenty days old stores ten days, not thirty.
    const limits = sessionLimits(session.remembered);
    const recordTtl = refreshRecordTtlSeconds(session);
    await storeDb().$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
        VALUES (${REFRESH_KEY(hash)}, 'refresh', ${session.user_id}, ${JSON.stringify(session)}::jsonb,
                now() + ${SECONDS(recordTtl)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`;
      // SEC-05: a sign-in arms the idle marker; a rotation does not, because a browser refreshing on its own is not a person at the desk.
      if (armIdle && session.sid) {
        await tx.$executeRaw`
          INSERT INTO auth_sessions (key, kind, value, expires_at)
          VALUES (${IDLE_KEY(session.sid)}, 'idle', to_jsonb(${limits.idle}::int), now() + ${SECONDS(limits.idle)})
          ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
      }
    });
  },

  async consumeRefreshToken(token) {
    const hash = hashToken(token);
    return storeDb().$transaction(async (tx) => {
      // First statement on purpose: it takes the row lock, so a concurrent caller waits here and then matches nothing.
      const taken = await tx.$queryRaw<{ value: RefreshSession }[]>`
        DELETE FROM auth_sessions
        WHERE key = ${REFRESH_KEY(hash)} AND expires_at > now()
        RETURNING value`;
      if (taken.length === 0) return null;
      const session = taken[0].value;
      const grace: GraceRecord = { user_id: session.user_id, sid: session.sid, started_ms: session.started_ms, remembered: session.remembered, at: Date.now() };
      await tx.$executeRaw`
        INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
        VALUES (${REFRESH_GRACE_KEY(hash)}, 'grace', ${session.user_id}, ${JSON.stringify(grace)}::jsonb,
                now() + ${SECONDS(REFRESH_GRACE_SECONDS)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`;
      await tx.$executeRaw`
        INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
        VALUES (${REFRESH_USED_KEY(hash)}, 'used', ${session.user_id}, to_jsonb(${session.user_id}::text),
                now() + ${SECONDS(REFRESH_TOKEN_TTL_SECONDS)})
        ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
      return session;
    });
  },

  async findGrace(token) {
    const rows = await storeDb().$queryRaw<{ value: GraceRecord }[]>`
      SELECT value FROM auth_sessions WHERE key = ${REFRESH_GRACE_KEY(hashToken(token))} AND expires_at > now()`;
    return rows.length === 0 ? null : rows[0].value;
  },

  async findUsedBy(token) {
    const rows = await storeDb().$queryRaw<{ user_id: string | null }[]>`
      SELECT user_id FROM auth_sessions WHERE key = ${REFRESH_USED_KEY(hashToken(token))} AND expires_at > now()`;
    return rows.length === 0 ? null : rows[0].user_id;
  },

  async revokeRefreshToken(token) {
    const rows = await storeDb().$queryRaw<{ key: string }[]>`
      DELETE FROM auth_sessions WHERE key = ${REFRESH_KEY(hashToken(token))} AND expires_at > now() RETURNING key`;
    return rows.length > 0;
  },

  async peekRefreshToken(token) {
    const rows = await storeDb().$queryRaw<{ value: RefreshSession }[]>`
      SELECT value FROM auth_sessions WHERE key = ${REFRESH_KEY(hashToken(token))} AND expires_at > now()`;
    return rows.length === 0 ? null : rows[0].value;
  },

  // The per-user index is a column here, not a set beside the tokens: one statement ends every session, and its row count is the answer.
  async revokeAllRefreshTokens(userId) {
    const rows = await storeDb().$queryRaw<{ key: string }[]>`
      DELETE FROM auth_sessions WHERE kind = 'refresh' AND user_id = ${userId} RETURNING key`;
    return rows.length;
  },

  async countRefreshTokens(userId) {
    const rows = await storeDb().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM auth_sessions
      WHERE kind = 'refresh' AND user_id = ${userId} AND expires_at > now()`;
    return rows[0]?.n ?? 0;
  },

  // `true` when the marker was still live: that is `EXPIRE`'s answer in the Redis path, and it is what makes an idle session idle.
  async touchIdle(sid) {
    // The marker's own value is the window it lives by: 1 h for an ordinary session, 12 h for a remembered one, so a
    // remembered session is not cut off after an hour and an ordinary one is not kept alive for twelve.
    const changed = await storeDb().$executeRaw`
      UPDATE auth_sessions SET expires_at = now() + ((value #>> '{}')::int) * interval '1 second'
      WHERE key = ${IDLE_KEY(sid)} AND expires_at > now()`;
    return changed === 1;
  },

  async hasIdle(sid) {
    const rows = await storeDb().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM auth_sessions WHERE key = ${IDLE_KEY(sid)} AND expires_at > now()`;
    return rows.length > 0;
  },

  async endIdle(sid) {
    await storeDb().$executeRaw`DELETE FROM auth_sessions WHERE key = ${IDLE_KEY(sid)}`;
  },

  async markRevokedBefore(userId) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
      VALUES (${REVOKED_BEFORE_KEY(userId)}, 'revoked_before', ${userId}, to_jsonb(${Date.now()}::bigint),
              now() + ${SECONDS(ACCESS_TOKEN_TTL_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`;
  },

  async revokedBefore(userId) {
    const rows = await storeDb().$queryRaw<{ value: number | string }[]>`
      SELECT value FROM auth_sessions WHERE key = ${REVOKED_BEFORE_KEY(userId)} AND expires_at > now()`;
    return rows.length === 0 ? null : Number(rows[0].value);
  },

  // AUD-22: sign-in takes an attempt slot before it checks a password, so parallel guesses past the limit are refused unchecked. The window slides with every
  // attempt, exactly as `INCR` then `EXPIRE` did; resetting the count without moving the window (or the reverse) is the bug this statement exists to prevent.
  async recordLoginFailure(userId) {
    const rows = await storeDb().$queryRaw<{ counter: number }[]>`
      INSERT INTO auth_sessions AS s (key, kind, user_id, counter, expires_at)
      VALUES (${LOGIN_FAIL_KEY(userId)}, 'login_fail', ${userId}, 1, now() + ${SECONDS(LOGIN_LOCK_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET
        counter = CASE WHEN s.expires_at <= now() THEN 1 ELSE s.counter + 1 END,
        expires_at = now() + ${SECONDS(LOGIN_LOCK_SECONDS)}
      RETURNING counter`;
    return rows[0].counter;
  },

  async releaseLoginAttempt(userId) {
    await storeDb().$executeRaw`
      UPDATE auth_sessions SET counter = GREATEST(counter - 1, 0)
      WHERE key = ${LOGIN_FAIL_KEY(userId)} AND expires_at > now()`;
  },

  async lockAccount(userId) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
      VALUES (${LOGIN_LOCK_KEY(userId)}, 'login_lock', ${userId}, 'true'::jsonb, now() + ${SECONDS(LOGIN_LOCK_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
  },

  async lockRemainingSeconds(userId) {
    const rows = await storeDb().$queryRaw<{ seconds: number | null }[]>`
      SELECT ceil(extract(epoch FROM (expires_at - now())))::int AS seconds
      FROM auth_sessions WHERE key = ${LOGIN_LOCK_KEY(userId)} AND expires_at > now()`;
    return rows.length === 0 || rows[0].seconds === null ? 0 : Number(rows[0].seconds);
  },

  async clearLoginFailures(userId) {
    await storeDb().$executeRaw`
      DELETE FROM auth_sessions WHERE key IN (${LOGIN_FAIL_KEY(userId)}, ${LOGIN_LOCK_KEY(userId)})`;
  },

  async saveResetToken(token, userId) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
      VALUES (${RESET_KEY(hashToken(token))}, 'reset', ${userId}, to_jsonb(${userId}::text),
              now() + ${SECONDS(RESET_TOKEN_TTL_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`;
  },

  async consumeResetToken(token) {
    const rows = await storeDb().$queryRaw<{ user_id: string | null }[]>`
      DELETE FROM auth_sessions WHERE key = ${RESET_KEY(hashToken(token))} AND expires_at > now() RETURNING user_id`;
    return rows.length === 0 ? null : rows[0].user_id;
  },

  // Housekeeping: bounded, and never the reason a session is honoured or refused - every read filters on `expires_at` itself.
  async sweepExpired(limit) {
    const changed = await storeDb().$executeRaw`
      DELETE FROM auth_sessions WHERE key IN (
        SELECT key FROM auth_sessions WHERE expires_at <= now() LIMIT ${limit})`;
    return changed;
  },

  async ready() {
    try {
      await storeDb().$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  },
});

export { postgresSessionStore };
