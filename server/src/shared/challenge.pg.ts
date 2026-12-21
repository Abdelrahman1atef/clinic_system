import type { PrismaClient } from '@prisma/client';
import { storeDb } from '../config/session-store-db';
import type { ChallengeStore } from './challenge-store';

/**
 * 079 (#360): the local profile's challenge store - the same five-minute, single-use contract as the Redis one, in the database the clinic already has.
 *
 * The primitives are the ones `shared/challenge.ts` has always needed, and each one is one statement for the reason the Redis version gave: `SET NX` was the
 * point of `storeChallengeIfAbsent`, and `GETDEL` was the point of `consumeChallenge`. Two callers that both read an empty slot and then write must not both win,
 * and two callers that both read a live challenge must not both be handed it - in a sign-in that is the difference between one factor enrolment and two.
 *
 * **The statements are `$executeRawUnsafe`/`$queryRawUnsafe` with `$n` placeholders, not tagged templates**, and that is deliberate: a tagged template needs
 * `Prisma.sql`, which is a *value* import of the ORM, and `tests/architecture/layering.test.ts` refuses one in `shared/` for the right reason - a seam that
 * reaches for the ORM is a second data layer. Every value here is still a bound parameter; nothing is interpolated into the SQL.
 *
 * It runs on the store role's connection (`app_session_store`), which is granted this table and the session and rate-limit tables and nothing else: a challenge
 * read of a clinic table through this module is refused by Postgres rather than by a validator that has to keep being right.
 */
const INSERT = 'INSERT INTO challenges (key, payload, expires_at) VALUES ($1, $2::jsonb, now() + ($3 * interval \'1 second\'))';
const UPDATE = `${INSERT} ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`;

/**
 * `client` exists for the same reason `postgresLimiter` takes one: a test has to be able to act as a second process, which from the database's point of view is a
 * second connection. Production passes nothing and gets the store's own.
 */
export const postgresChallenges = (client: PrismaClient = storeDb()): ChallengeStore => ({
  kind: 'postgres',

  /**
   * Replaces whatever is under the key, with a fresh lifetime. **This is not Redis `SET` and it is not interchangeable with it**: the upsert overwrites a live
   * challenge rather than leaving it, which is what the sign-in wants - the screen that mints a factor secret must be able to refresh it - but a caller that needs
   * "keep the first one" wants `storeIfAbsent`, and a caller that needs "only if this token is still mine" wants `consume` first.
   */
  async store(key, payload, ttlSeconds) {
    await client.$executeRawUnsafe(UPDATE, key, JSON.stringify(payload), ttlSeconds);
  },

  async storeIfAbsent(key, payload, ttlSeconds) {
    // `ON CONFLICT DO NOTHING` is the `SET NX`: the row is the slot, and the caller that inserted it is the one that holds it.
    const rows = await client.$queryRawUnsafe<{ key: string }[]>(
      `${INSERT} ON CONFLICT (key) DO NOTHING RETURNING key`,
      key,
      JSON.stringify(payload),
      ttlSeconds,
    );
    return rows.length === 1;
  },

  async find(key) {
    const rows = await client.$queryRawUnsafe<{ payload: object }[]>(
      'SELECT payload FROM challenges WHERE key = $1 AND expires_at > now()',
      key,
    );
    return rows.length === 0 ? null : rows[0].payload;
  },

  async update(key, payload) {
    // The remaining lifetime is kept, not extended: an update is the enrolment screen holding its generated secret, and a screen that refreshes must not hold
    // that secret for longer than the challenge it belongs to.
    await client.$executeRawUnsafe(
      'UPDATE challenges SET payload = $2::jsonb WHERE key = $1 AND expires_at > now()',
      key,
      JSON.stringify(payload),
    );
  },

  async consume(key) {
    // **One statement, and it has to stay one.** A read followed by a delete lets two concurrent callers both see the challenge, which is the race this function
    // exists to close - the same guarantee `GETDEL` gave. Do not "simplify" this into a SELECT and a DELETE.
    const rows = await client.$queryRawUnsafe<{ payload: object }[]>(
      'DELETE FROM challenges WHERE key = $1 AND expires_at > now() RETURNING payload',
      key,
    );
    return rows.length === 0 ? null : rows[0].payload;
  },

  async remove(key) {
    await client.$executeRawUnsafe('DELETE FROM challenges WHERE key = $1', key);
  },

  async sweepExpired() {
    // Housekeeping only: every read already filters on `expires_at`, so this never decides whether a challenge is honoured.
    return client.$executeRawUnsafe('DELETE FROM challenges WHERE expires_at <= now()');
  },
});
