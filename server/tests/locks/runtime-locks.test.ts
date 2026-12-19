import { PrismaClient } from '@prisma/client';
import { TEST_STORE_DATABASE_URL, TEST_DB_ROLE_PASSWORD } from '../setup/env';
import { disconnectDb } from '../setup/db';
import { postgresLocks, sweepExpired, withLock } from '../../src/shared/lock';

/**
 * 079 (#270): the claims and cross-process locks, on the database.
 *
 * Two connections, not two clients in one process pretending: `app_session_store` is what a worker runs as, and two of them are what the database sees when two
 * servers are up. The properties under test are the ones that make a lock a lock -
 *
 *   1. two racers for one key leave exactly one holder, and the loser gets nothing;
 *   2. a holder that dies is freed by its lease expiring, and its late `unlock` cannot free the next holder's key;
 *   3. an unreachable store fails the operation instead of letting it run unprotected.
 *
 * The claims are the same rows with a different question asked (`claimOnce`): a notice that must go out once, where "sent twice" is the failure.
 */
const PREFIX = 'test:lock:';
const keys: string[] = [];

const keyOf = (name: string): string => {
  const key = `${PREFIX}${name}`;
  keys.push(key);
  return key;
};

const storeUrl = (): string => TEST_STORE_DATABASE_URL;
const openStore = () => new PrismaClient({ datasourceUrl: storeUrl() });

const a = openStore();
const b = openStore();
const locksA = postgresLocks(a);
const locksB = postgresLocks(b);

afterAll(async () => {
  await a.$executeRawUnsafe(`DELETE FROM runtime_locks WHERE "key" LIKE $1`, `${PREFIX}%`).catch(() => undefined);
  await a.$disconnect();
  await b.$disconnect();
  await disconnectDb();
});

describe('the lock store on the database (#270)', () => {
  it('leaves exactly one holder when two racers take the same key', async () => {
    const key = keyOf('race');
    const [first, second] = await Promise.all([locksA.tryLock(key, 30_000), locksB.tryLock(key, 30_000)]);
    const tokens = [first, second].filter((token): token is string => token !== null);
    expect(tokens).toHaveLength(1);
    // The loser did not proceed, and the row is the winner's.
    const [row] = await a.$queryRawUnsafe<{ owner: string }[]>(`SELECT "owner" FROM runtime_locks WHERE "key" = $1`, key);
    expect(row.owner).toBe(tokens[0]);
  });

  it('frees the key only for the token that holds it', async () => {
    const key = keyOf('release');
    const holder = await locksA.tryLock(key, 30_000);
    expect(holder).not.toBeNull();
    expect(await locksB.tryLock(key, 30_000)).toBeNull(); // held: the second process gets nothing
    expect(await locksB.unlock(key, 'not-the-owner')).toBe(false); // a wrong token frees nothing
    expect(await locksA.unlock(key, holder as string)).toBe(true);
    expect(await locksB.tryLock(key, 30_000)).not.toBeNull(); // and now the key is free
  });

  it('takes over a key whose holder died, and the dead holder cannot free the new one', async () => {
    const key = keyOf('crash');
    // A holder that took the key and then died: its row is there, its lease is not.
    await a.$executeRawUnsafe(
      `INSERT INTO runtime_locks ("key", "owner", "expires_at") VALUES ($1, 'dead-process', now() - interval '1 second')`,
      key,
    );
    const newHolder = await locksB.tryLock(key, 30_000);
    expect(newHolder).not.toBeNull();
    expect(newHolder).not.toBe('dead-process');
    // The crashed holder waking up must not free the key the next process now owns.
    expect(await locksA.unlock(key, 'dead-process')).toBe(false);
    expect(await locksA.tryLock(key, 30_000)).toBeNull(); // still the live holder's
    expect(await locksB.extendLock(key, newHolder as string, 30_000)).toBe(true);
    expect(await locksA.extendLock(key, 'not-the-owner', 30_000)).toBe(false); // only the holder's token extends the lease
  });

  it('does not extend a lease for a token that has lost it', async () => {
    const key = keyOf('extend');
    const holder = await locksA.tryLock(key, 30_000);
    expect(await locksA.extendLock(key, holder as string, 60_000)).toBe(true);
    const [row] = await a.$queryRawUnsafe<{ seconds: number }[]>(
      `SELECT extract(epoch FROM ("expires_at" - now()))::int AS seconds FROM runtime_locks WHERE "key" = $1`,
      key,
    );
    expect(row.seconds).toBeGreaterThan(50);
    await locksA.unlock(key, holder as string);
    expect(await locksA.extendLock(key, holder as string, 60_000)).toBe(false);
  });

  it('claims once: the second racer gets nothing, and a released claim can be taken again', async () => {
    const key = keyOf('notice');
    const [first, second] = await Promise.all([locksA.claimOnce(key, 30_000), locksB.claimOnce(key, 30_000)]);
    const winners = [first, second].filter((token): token is string | null => token !== null);
    expect(winners).toHaveLength(1);
    // Nothing was sent: the claim goes back, and the next run can send it.
    expect(await locksA.releaseClaim(key, winners[0] as string)).toBe(true);
    expect(await locksB.claimOnce(key, 30_000)).not.toBeNull();
  });

  it('refuses a second taker on a claim whose retention has passed - a claim is never taken over', async () => {
    const key = keyOf('notice-expired');
    // A claim whose retention ran out: the row is still there, which is the claim. A notice attempted once must not be sent again just because time passed.
    await a.$executeRawUnsafe(
      `INSERT INTO runtime_locks ("key", "owner", "expires_at") VALUES ($1, 'attempted-long-ago', now() - interval '1 day')`,
      key,
    );
    expect(await locksB.claimOnce(key, 30_000)).toBeNull();
    expect(await locksA.claimOnce(key, 30_000)).toBeNull();
    const [row] = await a.$queryRawUnsafe<{ owner: string }[]>(`SELECT "owner" FROM runtime_locks WHERE "key" = $1`, key);
    expect(row.owner).toBe('attempted-long-ago'); // untouched: nothing took it over
  });

  it('sweeps an expired claim row (so a new claim can be made) and leaves a live one alone', async () => {
    const expired = keyOf('sweep-expired');
    const live = keyOf('sweep-live');
    await a.$executeRawUnsafe(
      `INSERT INTO runtime_locks ("key", "owner", "expires_at") VALUES ($1, 'attempted-long-ago', now() - interval '1 day')`,
      expired,
    );
    expect(await locksA.claimOnce(live, 60_000)).not.toBeNull(); // a live claim: retention has not passed
    expect(await sweepExpired()).toBeGreaterThanOrEqual(1);
    const remaining = await a.$queryRawUnsafe<{ key: string }[]>(
      `SELECT "key" FROM runtime_locks WHERE "key" IN ($1, $2) ORDER BY "key"`, expired, live);
    expect(remaining.map((r) => r.key)).toEqual([live]); // the expired claim is gone, the live one is untouched
    expect(await locksA.claimOnce(expired, 30_000)).not.toBeNull(); // and a genuinely new claim can be made now
  });

  it('turns a missing store into a rejection the caller can catch, not a synchronous throw', async () => {
    // The bug this pins: a plain arrow around `storeDb()` throws before its promise exists, so `sweepExpired().catch(...)` at the boot call site never runs and
    // the process stops - while the comment there promises the opposite. A module loaded without the store must still hand back a promise.
    const saved = process.env.DATABASE_SESSION_STORE_URL;
    delete process.env.DATABASE_SESSION_STORE_URL;
    let mod!: typeof import('../../src/shared/lock');
    jest.isolateModules(() => {
      mod = require('../../src/shared/lock') as typeof import('../../src/shared/lock');
    });
    try {
      // Called for its shape, not its result: the call itself must not throw, and the promise it hands back must reject.
      let call!: Promise<number>;
      expect(() => { call = mod.sweepExpired(); }).not.toThrow();
      await expect(call).rejects.toThrow(/DATABASE_SESSION_STORE_URL/);
    } finally {
      process.env.DATABASE_SESSION_STORE_URL = saved;
    }
  });

  it('fails closed: an unreachable store refuses the operation instead of running unprotected', async () => {
    const dead = new PrismaClient({ datasourceUrl: `postgres://app_session_store:${TEST_DB_ROLE_PASSWORD}@127.0.0.1:1/nowhere?connect_timeout=1` });
    try {
      await expect(postgresLocks(dead).tryLock(keyOf('dead-store'), 30_000)).rejects.toThrow();
    } finally {
      await dead.$disconnect().catch(() => undefined);
    }
  });

  it('releases the key when the body throws, and never swallows the body error', async () => {
    const key = keyOf('body-throws');
    const failure = new Error('the body failed');
    // `withLock` on the installation's store, which is this store: the release is a `finally`, the error is the body's own.
    await expect(withLock(key, 30_000, async () => { throw failure; })).rejects.toBe(failure);
    // The key is free immediately - not in thirty seconds, when the lease would have run out.
    const holder = await locksA.tryLock(key, 30_000);
    expect(holder).not.toBeNull();
    expect(await locksA.unlock(key, holder as string)).toBe(true);
  });

  it('reports `held: false` to the second caller while the first is inside the body', async () => {
    const key = keyOf('busy');
    let release: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => { release = resolve; });
    const first = withLock(key, 30_000, async () => { await inside; return 'done'; });
    await new Promise((resolve) => setTimeout(resolve, 100)); // let the first take it
    expect(await withLock(key, 30_000, async () => 'second')).toEqual({ held: false });
    release();
    expect(await first).toEqual({ held: true, value: 'done' });
  });
});
