import type { PrismaClient } from '@prisma/client';
import {
  consumeChallenge, findChallenge, removeChallenge, storeChallenge, storeChallengeIfAbsent, sweepExpiredChallenges, updateChallenge,
} from '../modules/auth/challenge.repository';
import { storeDb } from '../config/session-store-db';
import type { ChallengeStore } from './challenge-store';

/**
 * 079 (#360): the local profile's challenge store - the same five-minute, single-use contract as the Redis one, in the database the clinic already has.
 *
 * The primitives are the ones `shared/challenge.ts` has always needed, and each one is one statement for the reason the Redis version gave: `SET NX` was the
 * point of `storeChallengeIfAbsent`, and `GETDEL` was the point of `consumeChallenge`. Two callers that both read an empty slot and then write must not both win,
 * and two callers that both read a live challenge must not both be handed it - in a sign-in that is the difference between one factor enrolment and two.
 *
 * **The statements are in `modules/auth/challenge.repository.ts`, and this file is the contract.** The SQL cannot live here: `shared/` may not import `Prisma`
 * as a value, and the tagged template is what makes the binding Prisma's job instead of a convention - so the seam names the operations and the repository holds
 * the statements, the same split `session-store.ts` and its `*.pg.ts` layer have.
 *
 * It runs on the store role's connection (`app_session_store`), which is granted this table and the session and rate-limit tables and nothing else: a challenge
 * read of a clinic table through this module is refused by Postgres rather than by a validator that has to keep being right.
 */

/**
 * `client` exists for the same reason `postgresLimiter` takes one: a test has to be able to act as a second process, which from the database's point of view is a
 * second connection. Production passes nothing and gets the store's own.
 */
/** A sweep is housekeeping, and a bounded one cannot hold a lock on the table for a machine that was off for a month. */
const SWEEP_LIMIT = 1000;

export const postgresChallenges = (client: PrismaClient = storeDb()): ChallengeStore => ({
  kind: 'postgres',

  /** Replaces whatever is under the key - not Redis `SET`; `storeChallenge` says why, and `storeIfAbsent` is the "keep the first one" operation. */
  async store(key, payload, ttlSeconds) {
    await storeChallenge(key, payload, ttlSeconds, client);
  },

  storeIfAbsent(key, payload, ttlSeconds) {
    return storeChallengeIfAbsent(key, payload, ttlSeconds, client);
  },

  find(key) {
    return findChallenge(key, client);
  },

  async update(key, payload) {
    await updateChallenge(key, payload, client);
  },

  consume(key) {
    return consumeChallenge(key, client);
  },

  async remove(key) {
    await removeChallenge(key, client);
  },

  sweepExpired() {
    return sweepExpiredChallenges(SWEEP_LIMIT, client);
  },
});
