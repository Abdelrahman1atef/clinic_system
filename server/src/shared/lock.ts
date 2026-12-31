import { randomUUID } from 'crypto';
import type { PrismaClient } from '@prisma/client';
import { logger } from '../config/logger';
import { storeDb } from '../config/session-store-db';

/**
 * 079 (#270): the claims and cross-process locks, on the database the clinic already has.
 *
 * This module used to be Redis `SET key <token> NX PX <ttl>`, and the contract it publishes has not changed - `tryLock` answers the holder's token or `null`,
 * `unlock` frees the key only for the token that holds it, `extendLock` keeps a long run's lease alive and says whether it still holds it, `withLock` wraps a
 * body. The five callers (`campaign.runner`, `subscription.service`, `clinic-einvoice.report`, `platform-billing.run`, `lifecycle.service`) are unchanged.
 *
 * The row is `runtime_locks(key, owner, expires_at)` and the three statements that matter are in `lock.pg.ts`. Two things are deliberate:
 *
 *   * **The database's clock, never the process's.** `now()` decides expiry, so two servers whose clocks disagree cannot disagree about whether a lease is
 *     still live - which is exactly the disagreement that lets two holders in.
 *   * **The opposite rule lives in `shared/cache.ts`.** A cache that cannot reach its store queries straight through and caches nothing - latency paid,
 *     correctness kept - because a request must not fail over a cache. A lock is not a cache: it is the thing that stops two billing runs from overlapping, so
 *     the same absence refuses the operation. If you are here to make this "degrade gracefully" the way the cache does, that is the bug.
 *   * **No fallback and no in-process lock.** The store connects as `app_session_store` and refuses to exist without `DATABASE_SESSION_STORE_URL`; a store that
 *     is unreachable throws and the caller's operation does not proceed. An operation that runs unprotected because the lock store was down is the one failure
 *     mode worse than the operation not running: two billing runs at once is money, and two campaign runners is a duplicate send.
 */

export interface LockStore {
  /** The holder's token, or `null` when a live holder has the key. */
  tryLock(key: string, ttlMs: number): Promise<string | null>;
  /** Frees the key if `token` still holds it; `true` when it did. */
  unlock(key: string, token: string): Promise<boolean>;
  /** Pushes the lease out for the current holder; `false` when `token` no longer holds it. */
  extendLock(key: string, token: string, ttlMs: number): Promise<boolean>;
  /**
   * Takes a claim that must happen once: the claim's token for the caller that took it, `null` for everyone else.
   *
   * A claim is **never taken over**. A claim means "this notice has already been attempted", so a second attempt must not happen - and taking over an expired claim
   * is exactly the duplicate the claim exists to prevent. `ttlMs` is how long the row is kept, a retention window, not a lease: while the row is there the claim
   * stands, and only its deletion ends it.
   */
  claimOnce(key: string, ttlMs: number): Promise<string | null>;
  /** Gives a claim back - only the token that took it can, so a late release never frees a claim taken after the lease expired. */
  releaseClaim(key: string, token: string): Promise<boolean>;
  /**
   * Whether a live holder holds `key` right now. A read, never a claim: it writes nothing, takes nothing over and renews nothing, so a caller may ask it as
   * often as it likes. Its one job is to let a decision rest on "is anybody actually running this" rather than on a proxy for it.
   */
  isHeld(key: string): Promise<boolean>;
}

const MILLISECONDS = (ms: number) => Math.max(1, Math.round(ms));

/**
 * `client` exists so a test can hit the store from a **second connection** - what a second process looks like to the database. Production passes nothing and
 * gets the store's own connection, `app_session_store`.
 */
export const postgresLocks = (client: PrismaClient = storeDb()): LockStore => ({
  async tryLock(key, ttlMs) {
    const owner = randomUUID();
    // One statement: insert the key, or take it over if its lease has passed. `xmax = 0` distinguishes the two - a fresh insert leaves the transaction's
    // xmax at zero, an update of an existing row does not - so a takeover of a crashed or overrunning holder's key can be logged rather than passing unseen.
    const rows = await client.$queryRaw<{ owner: string; taken_over: boolean }[]>`
      INSERT INTO runtime_locks AS l ("key", "owner", "expires_at")
      VALUES (${key}, ${owner}, now() + ${MILLISECONDS(ttlMs)} * interval '1 millisecond')
      ON CONFLICT ("key") DO UPDATE SET "owner" = EXCLUDED."owner", "expires_at" = EXCLUDED."expires_at"
      WHERE l."expires_at" < now()
      RETURNING l."owner" AS owner, (xmax <> 0) AS taken_over`;
    const row = rows[0];
    if (!row) return null; // a live holder has it; nothing was written
    if (row.taken_over) {
      logger.warn('Lock taken over after its lease expired: the previous holder crashed or overran', { key, owner });
    }
    return owner;
  },

  async unlock(key, token) {
    // Compare-and-delete: a holder whose lease expired must never free the lock the next holder took.
    const changed = await client.$executeRaw`
      DELETE FROM runtime_locks WHERE "key" = ${key} AND "owner" = ${token}`;
    return changed === 1;
  },

  async extendLock(key, token, ttlMs) {
    const changed = await client.$executeRaw`
      UPDATE runtime_locks SET "expires_at" = now() + ${MILLISECONDS(ttlMs)} * interval '1 millisecond'
      WHERE "key" = ${key} AND "owner" = ${token}`;
    return changed === 1;
  },

  async isHeld(key) {
    // The database's clock, for the same reason `tryLock` uses it: two servers whose clocks disagree must not disagree about whether a holder is live.
    const rows = await client.$queryRaw<{ held: boolean }[]>`
      SELECT true AS held FROM runtime_locks WHERE "key" = ${key} AND "expires_at" > now() LIMIT 1`;
    return rows.length > 0;
  },

  async claimOnce(key, ttlMs) {
    // `DO NOTHING`, never a takeover: the row's presence is the claim. A claim whose retention has passed is still a claim - a second send is the failure this
    // exists to prevent - so only a delete (the caller giving it back, or a retention sweep) ends it. The loser writes nothing and learns so from the empty result.
    const owner = randomUUID();
    const rows = await client.$queryRaw<{ owner: string }[]>`
      INSERT INTO runtime_locks AS l ("key", "owner", "expires_at")
      VALUES (${key}, ${owner}, now() + ${MILLISECONDS(ttlMs)} * interval '1 millisecond')
      ON CONFLICT ("key") DO NOTHING
      RETURNING l."owner" AS owner`;
    return rows[0]?.owner ?? null;
  },

  releaseClaim(key, token) {
    return this.unlock(key, token);
  },
});

/** The installation's store: `app_session_store`, or a refusal naming the variable to set. */
const locks = (): LockStore => postgresLocks(storeDb());

export const tryLock = (key: string, ttlMs: number): Promise<string | null> => locks().tryLock(key, ttlMs);

export const unlock = (key: string, token: string): Promise<boolean> => locks().unlock(key, token);

export const extendLock = (key: string, token: string, ttlMs: number): Promise<boolean> => locks().extendLock(key, token, ttlMs);

/** A notice, an alert, a run that must happen once: the claim's token for the caller that claimed it, `null` for every other. */
export const claimOnce = (key: string, ttlMs: number): Promise<string | null> => locks().claimOnce(key, ttlMs);

/** Gives a claim back when nothing was sent, so the next run sends it instead of losing it for the claim's lifetime. */
export const releaseClaim = (key: string, token: string): Promise<boolean> => locks().releaseClaim(key, token);

/**
 * Whether a live holder holds `key` - a read. Throws when the store is not configured, like every other call here, so a caller that must not fail over it
 * decides what "cannot tell" means for it.
 */
export const isHeld = (key: string): Promise<boolean> => locks().isHeld(key);

/**
 * Deletes every row whose retention has passed. The daily cleanup runs it, and so does a process at boot - an installation that was stopped for a while should not
 * carry stale rows until the next daily run.
 *
 * What the sweep means differs by kind, and that is the whole reason the two kinds are one table but two decisions:
 *
 *   * an expired **lock** row is harmless either way - a lock is taken over when its lease has passed, so the sweep only tidies it up;
 *   * an expired **claim** row is the point of the sweep. Deleting it is what allows a genuinely new claim after the retention window, which is the only thing
 *     that ever ends a claim: a claim is never taken over, so without this the row would refuse a new claim forever.
 *
 * Until the sweep runs, a claim whose retention has passed still refuses a second taker - the row is still there, and that is deliberate.
 */
export const sweepExpired = async (): Promise<number> => {
  // `async` on purpose: `storeDb()` throws when the store is not configured, and a caller that writes `sweepExpired().catch(...)` must be able to catch it. A plain
  // arrow throws before the promise exists, the `.catch` never runs, and at boot that reaches the outer catch and stops the process - the opposite of what the
  // comment at the call site promises.
  const client = storeDb();
  return client.$executeRaw`DELETE FROM runtime_locks WHERE "expires_at" < now()`;
};

/**
 * Audit 2026-10-19 (AUD-11): runs `fn` while holding `key`, always released afterwards; `{ held: false }` when someone else holds it (the caller skips or
 * refuses). Not reentrant - take it at an entry point, never in a helper it calls.
 *
 * The release is in a `finally` and the body's error is never swallowed: a body that throws must not leave the key held until the lease expires, which for the
 * lifecycle run's six-hour lease would be most of a day of lost ticks.
 */
export const withLock = async <T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<{ held: true; value: T } | { held: false }> => {
  const store = locks();
  const token = await store.tryLock(key, ttlMs);
  if (!token) return { held: false };
  try {
    return { held: true, value: await fn() };
  } finally {
    await store.unlock(key, token).catch(() => undefined);
  }
};
