import type { PrismaClient } from '@prisma/client';
import { storeDb } from '../../config/session-store-db';

/**
 * 079 (#360): the statements behind `shared/challenge.pg.ts`, which is the `ChallengeStore` for the local profile - a clinic's own machine, with no Redis.
 *
 * **The SQL lives here for the reason every other statement in this codebase lives in a repository or a `*.pg.ts` layer: tagged templates.** `shared/` may not
 * import `Prisma` as a value (`tests/architecture/layering.test.ts`), so a store that composed fragments there would have reached for `Prisma.sql` and been
 * refused - and the shortcut that got around that, building the statement from a string, is refused in turn by `tests/architecture/no-raw-unsafe.test.ts` and
 * `security.test.ts`.
 * Both guards are right, and together they leave one shape: the statements sit in the approved layer, written as templates, where the binding is Prisma's job
 * rather than a convention the next edit has to keep.
 *
 * It runs on the store role's connection (`app_session_store`), granted this table and the session and rate-limit tables and nothing else: a read of a clinic
 * table through this module is refused by Postgres rather than by a validator that has to keep being right.
 *
 * `client` exists for the same reason `postgresLimiter` takes one: a test has to be able to act as a second process, which from the database's point of view is a
 * second connection. Production passes nothing and gets the store's own.
 */
type Client = PrismaClient;

/**
 * Replaces whatever is under the key, with a fresh lifetime. **This is not Redis `SET` and it is not interchangeable with it**: the upsert overwrites a live
 * challenge rather than leaving it, which is what the sign-in wants - the screen that mints a factor secret must be able to refresh it - but a caller that needs
 * "keep the first one" wants `storeChallengeIfAbsent`, and a caller that needs "only if this token is still mine" wants `consumeChallenge` first.
 */
export const storeChallenge = (key: string, payload: object, ttlSeconds: number, client: Client = storeDb()): Promise<number> =>
  client.$executeRaw`
    INSERT INTO challenges (key, payload, expires_at)
    VALUES (${key}, ${JSON.stringify(payload)}::jsonb, now() + ${ttlSeconds} * interval '1 second')
    ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`;

/** `ON CONFLICT DO NOTHING` is the `SET NX`: the row is the slot, and the caller that inserted it is the one that holds it. */
export const storeChallengeIfAbsent = async (key: string, payload: object, ttlSeconds: number, client: Client = storeDb()): Promise<boolean> => {
  const rows = await client.$queryRaw<{ key: string }[]>`
    INSERT INTO challenges (key, payload, expires_at)
    VALUES (${key}, ${JSON.stringify(payload)}::jsonb, now() + ${ttlSeconds} * interval '1 second')
    ON CONFLICT (key) DO NOTHING
    RETURNING key`;
  return rows.length === 1;
};

export const findChallenge = async (key: string, client: Client = storeDb()): Promise<object | null> => {
  const rows = await client.$queryRaw<{ payload: object }[]>`
    SELECT payload FROM challenges WHERE key = ${key} AND expires_at > now()`;
  return rows.length === 0 ? null : rows[0].payload;
};

/**
 * The remaining lifetime is kept, not extended: an update is the enrolment screen holding its generated secret, and a screen that refreshes must not hold that
 * secret for longer than the challenge it belongs to.
 */
export const updateChallenge = (key: string, payload: object, client: Client = storeDb()): Promise<number> =>
  client.$executeRaw`
    UPDATE challenges SET payload = ${JSON.stringify(payload)}::jsonb
    WHERE key = ${key} AND expires_at > now()`;

/**
 * **One statement, and it has to stay one.** A read followed by a delete lets two concurrent callers both see the challenge, which is the race this function
 * exists to close - the same guarantee `GETDEL` gave. Do not "simplify" this into a SELECT and a DELETE.
 */
export const consumeChallenge = async (key: string, client: Client = storeDb()): Promise<object | null> => {
  const rows = await client.$queryRaw<{ payload: object }[]>`
    DELETE FROM challenges WHERE key = ${key} AND expires_at > now() RETURNING payload`;
  return rows.length === 0 ? null : rows[0].payload;
};

export const removeChallenge = (key: string, client: Client = storeDb()): Promise<number> =>
  client.$executeRaw`DELETE FROM challenges WHERE key = ${key}`;

/**
 * Housekeeping only: every read already filters on `expires_at`, so this never decides whether a challenge is honoured. Bounded like the rate limiter's sweep, so
 * a machine that was off for a month does not turn one sweep into a long lock.
 */
export const sweepExpiredChallenges = (limit: number, client: Client = storeDb()): Promise<number> =>
  client.$executeRaw`
    DELETE FROM challenges WHERE key IN (
      SELECT key FROM challenges WHERE expires_at <= now() LIMIT ${limit})`;
