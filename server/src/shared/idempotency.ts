import { randomUUID } from 'crypto';
import redis, { redisConfigured } from '../config/redis';
import { env } from '../config/env';
import { storeDb } from '../config/session-store-db';
import { logger } from '../config/logger';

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
 * tenant row.
 *
 * **Both paths now claim before they run, and they claim the same way.** The Redis path used to be `get` -> `run` -> `set NX`, so the profile production
 * runs could still charge twice: two concurrent callers both found nothing, both ran, and one `set` lost. That was the bug this issue is named for, sitting
 * on the path a hosted deployment uses while the new one was fixed. It claims first now, with a sentinel, and both paths refuse a duplicate the same way.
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
  // The claim returns **its own token**, the same idea as `runtime_locks.owner`: both the write of the answer and the release after a failure are conditional on
  // it. Without it, a run that outlived the TTL would write its answer over a record another caller had already taken over, and a run that threw would delete
  // that caller's claim - the same lost-claim race in two directions. A token, not the expiry: the expiry goes through a JavaScript `Date`, loses the
  // microseconds Postgres stored, and a guard comparing the two never matches.
  let claimed: { claim: string }[];
  try {
    claimed = await db.$queryRaw<{ claim: string }[]>`
      INSERT INTO idempotency_records ("key", "claim", "expires_at")
      VALUES (${key}, gen_random_uuid(), now() + (${ttlSeconds} * interval '1 second'))
      ON CONFLICT ("key") DO UPDATE SET "expires_at" = EXCLUDED."expires_at", "result" = NULL, "claim" = EXCLUDED."claim"
        WHERE idempotency_records."expires_at" < now()
      RETURNING "claim"`;
  } catch (error) {
    throw new IdempotencyStoreUnavailable(key, error);
  }

  if (claimed.length === 1) {
    const handle = claimed[0].claim;
    let result: T;
    try {
      result = await run();
    } catch (error) {
      // **Give the claim back.** A row left behind with a future `expires_at` and no answer is indistinguishable from a live claim, so every retry inside the
      // retention window would poll for two seconds and then be told the operation is in flight - which is untrue, and on a payment path it turns one transient
      // failure into a thirty-day refusal. `releaseClaim` in `lock.ts` is the same move. Conditional on the handle, so a claim taken over by another caller after
      // our TTL ran out is not released by us.
      await db
        .$executeRaw`DELETE FROM idempotency_records WHERE "key" = ${key} AND "claim" = ${handle}::uuid AND "result" IS NULL`
        .catch(() => undefined);
      throw error;
    }
    const written = await db.$executeRaw`
      UPDATE idempotency_records SET "result" = ${JSON.stringify(result)}::jsonb
        WHERE "key" = ${key} AND "claim" = ${handle}::uuid AND "result" IS NULL`;
    if (written === 0) {
      // The operation ran, but its claim had expired and another caller took the key - so the operation may have run twice. Nothing can undo that here; what
      // this line buys is that it is never silent.
      logger.error('idempotency claim was taken over while the operation ran: the operation may have run twice', { key });
    }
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

/**
 * A claim's value: a prefix and a token, deliberately **not** JSON, so a recorded answer can never be mistaken for a claim (an answer is JSON, and a string
 * answer arrives quoted).
 */
const CLAIM_PREFIX = 'claim:';

/**
 * The two Redis operations that have to be conditional, and cannot be with `get` then `set`: a run that outlived its TTL must not overwrite the record another
 * caller has taken over, and a run that threw must not delete that caller's claim. One round trip each, compared inside Redis - the same guard the database path
 * gets from `WHERE "claim" = $1::uuid`, and the reason the token exists rather than a shared sentinel: with one constant there is no way to tell your claim from
 * somebody else's.
 */
const WRITE_IF_CLAIMED = `if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[1], ARGV[2], 'EX', ARGV[3]) return 1 else return 0 end`;
const RELEASE_IF_CLAIMED = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

/**
 * The hosted profile's path, and it claims before it runs.
 *
 * It used to be `get` -> `run` -> `set NX`: two concurrent callers both found nothing, both ran the operation, and one `set` lost the race - so the profile
 * production actually runs could still charge twice, which is the whole subject of #286. It claims first, polls for the answer, refuses after the same window
 * the database path uses, and guards both the write and the release on its own token. The two paths have one contract because they do the same four things.
 */
export const rememberOnceRedis = async <T>(key: string, ttlSeconds: number, run: () => Promise<T>): Promise<T> =>
  attemptRedis(key, ttlSeconds, run, true);

/** `mayRetake` mirrors the database path: a claim can expire or be released between the claim and the read, and retrying that once is correct - retrying it
 * without a bound would spin forever if a claim could never be taken. */
const attemptRedis = async <T>(key: string, ttlSeconds: number, run: () => Promise<T>, mayRetake: boolean): Promise<T> => {
  const token = `${CLAIM_PREFIX}${randomUUID()}`;
  const claimed = await redis.set(key, token, 'EX', ttlSeconds, 'NX');
  if (claimed !== 'OK') {
    const deadline = Date.now() + IN_FLIGHT_WAIT_MS;
    for (;;) {
      const seen = await redis.get(key);
      if (seen === null) {
        // Released by a failed run, or expired: the key is free again, so this caller takes it - once.
        if (mayRetake) return attemptRedis(key, ttlSeconds, run, false);
        throw new IdempotencyInFlight(key);
      }
      if (!seen.startsWith(CLAIM_PREFIX)) return JSON.parse(seen) as T;
      if (Date.now() >= deadline) throw new IdempotencyInFlight(key);
      await sleep(IN_FLIGHT_POLL_MS);
    }
  }
  let result: T;
  try {
    result = await run();
  } catch (error) {
    // Give the claim back, for the same reason the database path does: a failed operation must not hold the key for its whole retention window.
    await redis.eval(RELEASE_IF_CLAIMED, 1, key, token).catch(() => undefined);
    throw error;
  }
  const written = await redis.eval(WRITE_IF_CLAIMED, 1, key, token, JSON.stringify(result), String(ttlSeconds));
  if (Number(written) === 0) {
    // The operation ran, but its claim had expired and another caller took the key - so it may have run twice. Nothing can undo that here; this line is what
    // stops it being silent.
    logger.error('idempotency claim was taken over while the operation ran: the operation may have run twice', { key });
  }
  return result;
};

/**
 * #370: the database path is also taken when there is no Redis at all, not only when `SESSION_STORE=postgres` names it. The two switches are set together by
 * every profile we ship, but a `.env` copied between them can leave them disagreeing - and on that machine the choice this makes is between the durable store
 * and a store that is not there.
 */
export const rememberOnce = <T>(key: string, ttlSeconds: number, run: () => Promise<T>): Promise<T> =>
  env.SESSION_STORE === 'postgres' || !redisConfigured() ? rememberOncePostgres(key, ttlSeconds, run) : rememberOnceRedis(key, ttlSeconds, run);
