import { storeDb } from '../../src/config/session-store-db';
import { extendLock, tryLock, unlock } from '../../src/shared/lock';

const PREFIX = 'test:lock:';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const clear = () => storeDb().$executeRawUnsafe(`DELETE FROM runtime_locks WHERE "key" LIKE $1`, `${PREFIX}%`);

/**
 * 024 T007 (research R9): the campaign runner's organisation lock.
 *
 * 079 (#270): the lock is a row in `runtime_locks` rather than a Redis key, so this file no longer asserts on `GET`/`PTTL` - the row's owner and `expires_at`
 * are the same contract, and the two-process proofs (two real processes, one winner) live in `tests/locks/`.
 */
describe('the campaign lock', () => {
  beforeEach(clear);
  afterAll(clear);

  it('gives the lock to the first caller and refuses a second holder while it is held', async () => {
    const key = `${PREFIX}campaign:org:a`;
    const first = await tryLock(key, 55_000);
    expect(first).toEqual(expect.any(String));
    expect(await tryLock(key, 55_000)).toBeNull();
    const [row] = await storeDb().$queryRawUnsafe<{ owner: string; seconds: number }[]>(
      `SELECT "owner", extract(epoch FROM ("expires_at" - now()))::int AS seconds FROM runtime_locks WHERE "key" = $1`, key);
    expect(row.owner).toBe(first);
    expect(row.seconds).toBeGreaterThan(50);
    expect(row.seconds).toBeLessThanOrEqual(55);
  });

  it('frees the lock for its holder only: a foreign token cannot unlock it', async () => {
    const key = `${PREFIX}campaign:org:b`;
    const holder = await tryLock(key, 55_000);
    expect(await unlock(key, 'someone-else')).toBe(false);
    expect(await tryLock(key, 55_000)).toBeNull(); // still held
    expect(await unlock(key, holder as string)).toBe(true);
    expect(await tryLock(key, 55_000)).toEqual(expect.any(String)); // and now free
  });

  it('expires on its own, and an expired holder cannot free the next holder’s lock', async () => {
    const key = `${PREFIX}campaign:org:c`;
    const first = await tryLock(key, 50);
    expect(first).toEqual(expect.any(String));
    await wait(120);
    const second = await tryLock(key, 55_000);
    expect(second).toEqual(expect.any(String));
    expect(second).not.toBe(first);
    // The first holder wakes up: its lease is gone, so it must not free the second holder's lock.
    expect(await unlock(key, first as string)).toBe(false);
    expect(await extendLock(key, first as string, 55_000)).toBe(false);
    expect(await extendLock(key, second as string, 55_000)).toBe(true);
    expect(await unlock(key, second as string)).toBe(true);
  });
});
