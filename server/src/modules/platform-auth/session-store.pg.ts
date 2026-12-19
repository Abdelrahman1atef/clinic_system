import { Prisma } from '@prisma/client';
import { storeDb } from '../../config/session-store-db';
import {
  ACCESS_TOKEN_TTL_SECONDS, BASE_LOCK_SECONDS, FAIL_KEY, IDLE_KEY, IDLE_TTL_SECONDS, INVITE_KEY, LOCK_KEY, LOCK_LEVEL_KEY,
  MAX_LOCK_SECONDS, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REVOKED_BEFORE_KEY, STEP_UP_KEY, STEP_UP_TTL_SECONDS,
  hashToken, type PlatformSession,
} from './platform-auth.constants';
import type { PlatformSessionStore } from './session-store';

/**
 * 079 (#267): the local profile's platform state, in the database the clinic already has.
 *
 * It uses the **same table as the clinic realm** (`auth_sessions`, keyed by `platform:` prefixes) and the same role, `app_session_store` - so a clinic install
 * that runs the vendor console needs no second service and no new migration. The prefixes are the ones the Redis keys already had, which keeps the two
 * implementations readable side by side.
 *
 * Three properties are the whole of this file, and each is written so a later edit cannot lose it:
 *
 * 1. **`consumeSession` deletes first.** `DELETE ... RETURNING` takes the row lock, so a concurrent caller blocks and then finds nothing - that *is* the
 *    rotation's guarantee. A read-then-delete would hand two callers the same session.
 * 2. **Every read filters `expires_at > now()`.** Expiry is not a sweep's job: a row past its expiry is refused whether or not anything has swept it.
 * 3. **The escalation is one transaction under an advisory lock, per administrator.** The two Lua scripts were atomic because Redis runs a script alone;
 *    here the same property comes from `pg_advisory_xact_lock`, and it is what stops a burst of parallel guesses from each raising the lock level - the bug
 *    C2-06 fixed in the Redis path and the one that would lock an administrator out for a day instead of fifteen minutes.
 *
 * The level is deliberately **not** reset when a lock expires: it lives for a week, so the second lock in that week is twice the first. That is the escalation,
 * and it is the one behaviour a reader is most likely to "fix" by accident.
 */
const SECONDS = (seconds: number) => Prisma.sql`(${seconds} * interval '1 second')`;
const WEEK = Prisma.sql`interval '7 days'`;
const INT = (jsonb: Prisma.Sql) => Prisma.sql`(${jsonb}#>>'{}')::int`;

/** The administrator's escalation state is serialised per administrator, not globally. */
const lockAdmin = (tx: Prisma.TransactionClient, adminId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`platform-lock:${adminId}`}))`;

/** Seconds left on a running lock, 0 when there is none. */
const remaining = async (tx: Prisma.TransactionClient, adminId: string): Promise<number> => {
  const rows = await tx.$queryRaw<{ seconds: number }[]>`
    SELECT ceil(extract(epoch FROM (expires_at - now())))::int AS seconds
      FROM auth_sessions WHERE key = ${LOCK_KEY(adminId)} AND expires_at > now()`;
  return rows.length === 0 ? 0 : Number(rows[0].seconds);
};

/** Raises the level and sets the lock - the body of both Lua scripts, shared by them here because the statements are the same two. */
const lockNowIn = async (tx: Prisma.TransactionClient, adminId: string): Promise<number> => {
  const [level] = await tx.$queryRaw<{ level: number }[]>`
    INSERT INTO auth_sessions (key, kind, value, expires_at)
    VALUES (${LOCK_LEVEL_KEY(adminId)}, 'platform_lock_level', '1'::jsonb, now() + ${WEEK})
    ON CONFLICT (key) DO UPDATE
      SET value = to_jsonb(${INT(Prisma.sql`auth_sessions.value`)} + 1), expires_at = now() + ${WEEK}
    RETURNING ${INT(Prisma.sql`value`)} AS level`;
  // `INCR` returns 1 on the first call and the Lua takes one off, so the first lock is the base duration and the second is twice it.
  const seconds = Math.min(MAX_LOCK_SECONDS, BASE_LOCK_SECONDS * 2 ** (Number(level.level) - 1));
  await tx.$executeRaw`
    INSERT INTO auth_sessions (key, kind, value, expires_at)
    VALUES (${LOCK_KEY(adminId)}, 'platform_lock', '1'::jsonb, now() + ${SECONDS(seconds)})
    ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
  await tx.$executeRaw`DELETE FROM auth_sessions WHERE key = ${FAIL_KEY(adminId)}`;
  return seconds;
};

export const postgresPlatformSessions = (): PlatformSessionStore => ({
  kind: 'postgres',

  async saveSession(refreshToken, session, armIdle) {
    const hash = hashToken(refreshToken);
    await storeDb().$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO auth_sessions (key, kind, user_id, value, expires_at)
        VALUES (${REFRESH_KEY(hash)}, 'platform_refresh', ${session.admin_id}, ${JSON.stringify(session)}::jsonb,
                now() + ${SECONDS(REFRESH_TOKEN_TTL_SECONDS)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`;
      // SEC-05: a sign-in arms the idle marker, a rotation does not - a browser refreshing on its own is not a person at the desk.
      if (armIdle) {
        await tx.$executeRaw`
          INSERT INTO auth_sessions (key, kind, value, expires_at)
          VALUES (${IDLE_KEY(session.sid)}, 'platform_idle', 'true'::jsonb, now() + ${SECONDS(IDLE_TTL_SECONDS)})
          ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
      }
    });
  },

  async consumeSession(refreshToken) {
    // First statement, and the only one that matters: the delete takes the row lock, so a second caller waits here and then matches nothing.
    const taken = await storeDb().$queryRaw<{ value: PlatformSession }[]>`
      DELETE FROM auth_sessions WHERE key = ${REFRESH_KEY(hashToken(refreshToken))} AND expires_at > now()
      RETURNING value`;
    return taken.length === 0 ? null : taken[0].value;
  },

  async peekSession(refreshToken) {
    const rows = await storeDb().$queryRaw<{ value: PlatformSession }[]>`
      SELECT value FROM auth_sessions WHERE key = ${REFRESH_KEY(hashToken(refreshToken))} AND expires_at > now()`;
    return rows.length === 0 ? null : rows[0].value;
  },

  async endSession(sid) {
    await storeDb().$executeRaw`DELETE FROM auth_sessions WHERE key IN (${IDLE_KEY(sid)}, ${STEP_UP_KEY(sid)})`;
  },

  async revokeAdminSessions(adminId, exceptSid) {
    return storeDb().$transaction(async (tx) => {
      // The sessions themselves, in one statement - the administrator's index is the `user_id` column rather than a Redis set to keep in step.
      const gone = await tx.$queryRaw<{ value: PlatformSession }[]>`
        DELETE FROM auth_sessions
         WHERE kind = 'platform_refresh' AND user_id = ${adminId}
           AND (${exceptSid ?? null}::text IS NULL OR value->>'sid' IS DISTINCT FROM ${exceptSid ?? null})
        RETURNING value`;
      for (const row of gone) {
        await tx.$executeRaw`DELETE FROM auth_sessions WHERE key IN (${IDLE_KEY(row.value.sid)}, ${STEP_UP_KEY(row.value.sid)})`;
      }
      return gone.length;
    });
  },

  async markRevokedBefore(adminId) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, value, expires_at)
      VALUES (${REVOKED_BEFORE_KEY(adminId)}, 'platform_revoked_before', to_jsonb(${Date.now()}::bigint), now() + ${SECONDS(ACCESS_TOKEN_TTL_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`;
  },

  async revokedBefore(adminId) {
    // **`::bigint`, not the counter helper's `::int`.** This value is `Date.now()`, epoch milliseconds - 1_797_697_808_043 today, which is out of range for
    // `integer`. Casting it to int made every read throw `22003 value ... is out of range for type integer`, and because the middleware asks this on every
    // authenticated platform request, an administrator's next request after any revoke-all was a 500 instead of a refusal for the length of
    // `ACCESS_TOKEN_TTL_SECONDS` - with the revoke itself having succeeded, so nothing pointed at the cause. The counters below stay `::int`: they are small
    // numbers and the narrow cast is a check that they stay small.
    const rows = await storeDb().$queryRaw<{ value: bigint }[]>`
      SELECT (value#>>'{}')::bigint AS value FROM auth_sessions
       WHERE key = ${REVOKED_BEFORE_KEY(adminId)} AND expires_at > now()`;
    return rows.length === 0 ? null : Number(rows[0].value);
  },

  async touchIdle(sid) {
    // `EXPIRE` on a key that is already gone answers 0; the database equivalent is an update that matches nothing.
    const touched = await storeDb().$executeRaw`
      UPDATE auth_sessions SET expires_at = now() + ${SECONDS(IDLE_TTL_SECONDS)}
       WHERE key = ${IDLE_KEY(sid)} AND expires_at > now()`;
    return touched === 1;
  },

  async hasIdle(sid) {
    const rows = await storeDb().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM auth_sessions WHERE key = ${IDLE_KEY(sid)} AND expires_at > now()`;
    return rows.length > 0;
  },

  async setIdle(sid) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, value, expires_at)
      VALUES (${IDLE_KEY(sid)}, 'platform_idle', 'true'::jsonb, now() + ${SECONDS(IDLE_TTL_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
  },

  async grantStepUp(sid) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, value, expires_at)
      VALUES (${STEP_UP_KEY(sid)}, 'platform_stepup', 'true'::jsonb, now() + ${SECONDS(STEP_UP_TTL_SECONDS)})
      ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
  },

  async hasStepUp(sid) {
    const rows = await storeDb().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM auth_sessions WHERE key = ${STEP_UP_KEY(sid)} AND expires_at > now()`;
    return rows.length > 0;
  },

  async recordFailure(adminId, max) {
    return storeDb().$transaction(async (tx) => {
      await lockAdmin(tx, adminId);
      const [row] = await tx.$queryRaw<{ failures: number }[]>`
        INSERT INTO auth_sessions (key, kind, value, expires_at)
        VALUES (${FAIL_KEY(adminId)}, 'platform_fail', '1'::jsonb, now() + ${SECONDS(MAX_LOCK_SECONDS)})
        ON CONFLICT (key) DO UPDATE SET value = to_jsonb(${INT(Prisma.sql`auth_sessions.value`)} + 1), expires_at = now() + ${SECONDS(MAX_LOCK_SECONDS)}
        RETURNING ${INT(Prisma.sql`value`)} AS failures`;
      const failures = Number(row.failures);
      if (failures < max) return { failures, lockedForSeconds: 0 };
      return { failures, lockedForSeconds: await lockNowIn(tx, adminId) };
    });
  },

  async reserveAttempt(adminId, max) {
    return storeDb().$transaction(async (tx) => {
      // The advisory lock is what makes the burst behave like the Lua script: one caller at a time per administrator, so the first to pass the limit takes the
      // lock step and the rest see it already running instead of each raising the level.
      await lockAdmin(tx, adminId);
      const running = await remaining(tx, adminId);
      if (running > 0) return { attempt: 0, lockedForSeconds: running };
      const [row] = await tx.$queryRaw<{ attempt: number }[]>`
        INSERT INTO auth_sessions (key, kind, value, expires_at)
        VALUES (${FAIL_KEY(adminId)}, 'platform_fail', '1'::jsonb, now() + ${SECONDS(MAX_LOCK_SECONDS)})
        ON CONFLICT (key) DO UPDATE SET value = to_jsonb(${INT(Prisma.sql`auth_sessions.value`)} + 1), expires_at = now() + ${SECONDS(MAX_LOCK_SECONDS)}
        RETURNING ${INT(Prisma.sql`value`)} AS attempt`;
      const attempt = Number(row.attempt);
      if (attempt <= max) return { attempt, lockedForSeconds: 0 };
      return { attempt, lockedForSeconds: await lockNowIn(tx, adminId) };
    });
  },

  async releaseAttempt(adminId) {
    await storeDb().$transaction(async (tx) => {
      await lockAdmin(tx, adminId);
      const [row] = await tx.$queryRaw<{ n: number }[]>`
        UPDATE auth_sessions SET value = to_jsonb(${INT(Prisma.sql`value`)} - 1)
         WHERE key = ${FAIL_KEY(adminId)} AND expires_at > now()
         RETURNING ${INT(Prisma.sql`value`)} AS n`;
      if (row && Number(row.n) <= 0) await tx.$executeRaw`DELETE FROM auth_sessions WHERE key = ${FAIL_KEY(adminId)}`;
    });
  },

  async settleFailure(adminId, attempt, max) {
    if (attempt < max) return 0;
    return storeDb().$transaction(async (tx) => {
      await lockAdmin(tx, adminId);
      const running = await remaining(tx, adminId);
      return running > 0 ? running : lockNowIn(tx, adminId);
    });
  },

  async lockRemainingSeconds(adminId) {
    return storeDb().$transaction((tx) => remaining(tx, adminId));
  },

  async clearFailures(adminId) {
    await storeDb().$executeRaw`DELETE FROM auth_sessions WHERE key IN (${FAIL_KEY(adminId)}, ${LOCK_KEY(adminId)}, ${LOCK_LEVEL_KEY(adminId)})`;
  },

  async saveInvite(token, adminId) {
    await storeDb().$executeRaw`
      INSERT INTO auth_sessions (key, kind, value, expires_at)
      VALUES (${INVITE_KEY(hashToken(token))}, 'platform_invite', to_jsonb(${adminId}::text), now() + ${SECONDS(60 * 60)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`;
  },

  async consumeInvite(token) {
    const taken = await storeDb().$queryRaw<{ value: string }[]>`
      DELETE FROM auth_sessions WHERE key = ${INVITE_KEY(hashToken(token))} AND expires_at > now() RETURNING value`;
    return taken.length === 0 ? null : String(taken[0].value);
  },
});
