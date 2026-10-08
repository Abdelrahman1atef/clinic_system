import redis from '../../src/config/redis';
import { tryLock, unlock } from '../../src/shared/lock';

const PREFIX = 'test:lock:';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 024 T007 (research R9): the campaign runner's organisation lock (test Redis DB 1). */
describe('redis lock', () => {
  const clear = async () => {
    const keys = await redis.keys(`${PREFIX}*`);
    if (keys.length) await redis.del(...keys);
  };

  beforeEach(clear);
  afterAll(async () => {
    await clear();
    await redis.quit().catch(() => undefined);
  });

  it('gives the lock to the first caller and refuses a second holder while it is held', async () => {
    const key = `${PREFIX}campaign:org:a`;
    const first = await tryLock(key, 55_000);
    expect(first).toEqual(expect.any(String));
    expect(await tryLock(key, 55_000)).toBeNull();
    expect(await redis.get(key)).toBe(first);
    const ttl = await redis.pttl(key);
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(55_000);
  });

  it('frees the lock for its holder only: a foreign token cannot unlock it', async () => {
    const key = `${PREFIX}campaign:org:b`;
    const token = (await tryLock(key, 10_000)) as string;
    expect(await unlock(key, 'someone-else')).toBe(false);
    expect(await redis.get(key)).toBe(token);
    expect(await tryLock(key, 10_000)).toBeNull();

    expect(await unlock(key, token)).toBe(true);
    expect(await redis.exists(key)).toBe(0);
    expect(await unlock(key, token)).toBe(false);
    expect(await tryLock(key, 10_000)).toEqual(expect.any(String));
  });

  it('expires on its own, and an expired holder cannot free the next holder’s lock', async () => {
    const key = `${PREFIX}campaign:org:c`;
    const old = (await tryLock(key, 50)) as string;
    expect(old).toEqual(expect.any(String));
    await wait(120);
    const next = await tryLock(key, 10_000);
    expect(next).toEqual(expect.any(String));
    expect(next).not.toBe(old);
    expect(await unlock(key, old)).toBe(false);
    expect(await redis.get(key)).toBe(next);
  });

  it('locks each key on its own, and only one of many concurrent callers wins', async () => {
    const tokens = await Promise.all(Array.from({ length: 10 }, () => tryLock(`${PREFIX}campaign:org:d`, 10_000)));
    expect(tokens.filter(Boolean)).toHaveLength(1);
    expect(await tryLock(`${PREFIX}campaign:org:e`, 10_000)).toEqual(expect.any(String));
  });
});
