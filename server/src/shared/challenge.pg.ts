import { Prisma, type PrismaClient } from '@prisma/client';
import { storeDb } from '../config/session-store-db';
import type { ChallengeStore } from './challenge-store';

/**
 * 079 (#360): the local profile's challenge store - the same five-minute, single-use contract as the Redis one, in the database the clinic already has.
 *
 * The primitives are the ones `shared/challenge.ts` has always needed, and each one is one statement for the reason the Redis version gave: `SET NX` was the
 * point of `storeChallengeIfAbsent`, and `GETDEL` was the point of `consumeChallenge`. Two callers that both read an empty slot and then write must not both win,
 * and two callers that both read a live challenge must not both be handed it - in a sign-in that is the difference between one factor enrolment and two.
 *
 * It runs on the store role's connection (`app_session_store`), which is granted this table and the session and rate-limit tables and nothing else: a challenge
 * read of a clinic table through this module is refused by Postgres rather than by a validator that has to keep being right.
 */
const SECONDS = (seconds: number) => Prisma.sql`(${seconds} * interval '1 second')`;

/**
 * `client` exists for the same reason `postgresLimiter` takes one: a test has to be able to act as a second process, which from the database's point of view is a
 * second connection. Production passes nothing and gets the store's own.
 */
export const postgresChallenges = (client: PrismaClient = storeDb()): ChallengeStore => ({
  kind: 'postgres',

  async store(key, payload, ttlSeconds) {
    await client.$executeRaw`
      INSERT INTO challenges (key, payload, expires_at)
      VALUES (${key}, ${JSON.stringify(payload)}::jsonb, now() + ${SECONDS(ttlSeconds)})
      ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`;
  },

  async storeIfAbsent(key, payload, ttlSeconds) {
    // `ON CONFLICT DO NOTHING` is the `SET NX`: the row is the slot, and the caller that inserted it is the one that holds it.
    const rows = await client.$queryRaw<{ key: string }[]>`
      INSERT INTO challenges (key, payload, expires_at)
      VALUES (${key}, ${JSON.stringify(payload)}::jsonb, now() + ${SECONDS(ttlSeconds)})
      ON CONFLICT (key) DO NOTHING
      RETURNING key`;
    return rows.length === 1;
  },

  async find(key) {
    const rows = await client.$queryRaw<{ payload: unknown }[]>`
      SELECT payload FROM challenges WHERE key = ${key} AND expires_at > now()`;
    return rows.length === 0 ? null : rows[0].payload;
  },

  async update(key, payload) {
    // The remaining lifetime is kept, not extended: an update is the enrolment screen holding its generated secret, and a screen that refreshes must not hold
    // that secret for longer than the challenge it belongs to.
    await client.$executeRaw`
      UPDATE challenges SET payload = ${JSON.stringify(payload)}::jsonb WHERE key = ${key} AND expires_at > now()`;
  },

  async consume(key) {
    // **One statement, and it has to stay one.** A read followed by a delete lets two concurrent callers both see the challenge, which is the race this function
    // exists to close - the same guarantee `GETDEL` gave. Do not "simplify" this into a SELECT and a DELETE.
    const rows = await client.$queryRaw<{ payload: unknown }[]>`
      DELETE FROM challenges WHERE key = ${key} AND expires_at > now() RETURNING payload`;
    return rows.length === 0 ? null : rows[0].payload;
  },

  async remove(key) {
    await client.$executeRaw`DELETE FROM challenges WHERE key = ${key}`;
  },

  async sweepExpired() {
    // Housekeeping only: every read already filters on `expires_at`, so this never decides whether a challenge is honoured.
    const swept = await client.$executeRaw`DELETE FROM challenges WHERE expires_at <= now()`;
    return swept;
  },
});
