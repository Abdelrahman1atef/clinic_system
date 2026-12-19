import { Prisma } from '@prisma/client';
import redis from '../config/redis';
import { env } from '../config/env';
import { storeDb } from '../config/session-store-db';

/**
 * 079 (#286): the last `SET NX` on Redis that was not a lock - it stores the **answer** to a completed operation and replays it
 * for a repeat call. Nothing is held and nothing is released; the value is the point.
 *
 * It moved out of the lock migration (#270) for a reason that is the whole of this file: a lock store that is down must stop
 * the operation, but an idempotency store that is down has a different question to answer, and the answer here is **fail
 * closed**. A repeat call that cannot read the record cannot know whether the first call charged a card, so it refuses rather
 * than running again. This is the sandbox payment path, which is the closest thing this codebase has to money movement in
 * tests, and "we could not tell, so we charged again" is the failure it must not have.
 *
 * The store is chosen by `SESSION_STORE`, the switch the local profile already sets to `postgres` for the session and
 * rate-limit stores; this table is granted to the same role (`app_session_store`) and is infrastructure keyed globally, not a
 * tenant row. The hosted profile keeps Redis, unchanged, so this move alters nothing for a deployment that has it.
 */

/** The record is being written by another caller right now. The operation did not run here. */
export class IdempotencyInFlight extends Error {
  constructor(key: string) {
    super(`idempotency: ${key} is in flight; refusing to run the operation a second time`);
    this.name = 'IdempotencyInFlight';
  }
}

/** The store could not be read. A caller must not treat this as "not done yet". */
export class IdempotencyStoreUnavailable extends Error {
  constructor(key: string, cause: unknown) {
    super(`idempotency: ${key} could not be read (${cause instanceof Error ? cause.message : String(cause)}); refusing to run the operation`);
    this.name = 'IdempotencyStoreUnavailable';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long a second caller waits for the first one's answer before refusing. A payment call answers in milliseconds. */
const IN_FLIGHT_WAIT_MS = 2_000;
const IN_FLIGHT_POLL_MS = 25;

const seconds = (n: number) => Prisma.sql`(${n} * interval '1 second')`;

/**
 * Take the key, run the operation, record its answer. A repeat call returns the recorded answer and does not run it again.
 *
 * The claim is one statement: `ON CONFLICT ... DO UPDATE ... WHERE expires_at < now()` returns a row when the key was free or
 * its record had expired, and returns nothing when a live record is there. `DO NOTHING` would also be one statement but could
 * not take over an expired record, which is what keeps the table bounded.
 */
export const rememberOncePostgres = async <T>(key: string, ttlSeconds: number, run: () => Promise<T>): Promise<T> =>
  attempt(key, ttlSeconds, run, true);

/**
 * `mayRetake` is the one re-entry this function allows. The record can expire between the claim and the read, and then the key
 * is free again and the caller takes it; retrying that once is correct, and retrying it without a bound would spin forever if
 * the claim ever stopped taking over expired rows (which is exactly what the mutation in the test suite does).
 */
const attempt = async <T>(key: string, ttlSeconds: number, run: () => Promise<T>, mayRetake: boolean): Promise<T> => {
  const db = storeDb();
  let claimed: { key: string }[];
  try {
    claimed = await db.$queryRaw<{ key: string }[]>`
      INSERT INTO idempotency_records ("key", "expires_at")
      VALUES (${key}, now() + ${seconds(ttlSeconds)})
      ON CONFLICT ("key") DO UPDATE SET "expires_at" = EXCLUDED."expires_at", "result" = NULL
        WHERE idempotency_records."expires_at" < now()
      RETURNING "key"`;
  } catch (error) {
    throw new IdempotencyStoreUnavailable(key, error);
  }

  if (claimed.length === 1) {
    const result = await run();
    await db.$executeRaw`UPDATE idempotency_records SET "result" = ${JSON.stringify(result)}::jsonb WHERE "key" = ${key}`;
    return result;
  }

  // Somebody else holds the key. Read their answer; if it is not there yet, wait for it rather than running the operation.
  const deadline = Date.now() + IN_FLIGHT_WAIT_MS;
  for (;;) {
    let row: { result: unknown }[];
    try {
      row = await db.$queryRaw<{ result: unknown }[]>`SELECT "result" FROM idempotency_records WHERE "key" = ${key} AND "expires_at" > now()`;
    } catch (error) {
      throw new IdempotencyStoreUnavailable(key, error);
    }
    if (row.length === 0) {
      // The record expired between the claim and this read: the key is free again, so this caller takes it - once.
      if (mayRetake) return attempt(key, ttlSeconds, run, false);
      throw new IdempotencyInFlight(key);
    }
    if (row[0].result !== null && row[0].result !== undefined) return row[0].result as T;
    if (Date.now() >= deadline) throw new IdempotencyInFlight(key);
    await sleep(IN_FLIGHT_POLL_MS);
  }
};

/** The hosted profile's path: the same contract over Redis, unchanged from the `SET NX` it has always used. */
export const rememberOnceRedis = async <T>(key: string, ttlSeconds: number, run: () => Promise<T>): Promise<T> => {
  const seen = await redis.get(key);
  if (seen) return JSON.parse(seen) as T;
  const result = await run();
  await redis.set(key, JSON.stringify(result), 'EX', ttlSeconds, 'NX');
  return result;
};

export const rememberOnce = <T>(key: string, ttlSeconds: number, run: () => Promise<T>): Promise<T> =>
  env.SESSION_STORE === 'postgres' ? rememberOncePostgres(key, ttlSeconds, run) : rememberOnceRedis(key, ttlSeconds, run);
