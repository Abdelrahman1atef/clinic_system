import { cacheWith, type CacheClient } from '../../src/shared/cache';

/**
 * 079 (#272): the cache is not a dependency, and it is the one surface that must not fail closed.
 *
 * A clinic install has no Redis. With `CACHE_STORE=none` every read must go straight to the database and nothing must be written - the answer is the loader's,
 * every time - and invalidation must be a no-op rather than a call into a store that is not there. A store that *is* configured but unreachable has to behave
 * the same way: the read succeeds, the warning is logged, nothing is thrown. That is the difference from `shared/lock.ts`, where the same absence refuses the
 * operation.
 */
const fakeClient = () => {
  const store = new Map<string, string>();
  const calls = { get: 0, set: 0, del: 0, scan: 0 };
  const client: CacheClient = {
    async get(key) { calls.get += 1; return store.get(key) ?? null; },
    async set(key, value) { calls.set += 1; store.set(key, value); return 'OK'; },
    async del(...keys) { calls.del += 1; keys.forEach((k) => store.delete(k)); return keys.length; },
    async scan(_cursor, _m, pattern) { calls.scan += 1; const match = `${pattern}`.replace(/\*$/, ''); return ['0', [...store.keys()].filter((k) => k.startsWith(match))]; },
  };
  return { client, calls, store };
};

const brokenClient = (): CacheClient => ({
  async get() { throw new Error('connect ECONNREFUSED 127.0.0.1:6381'); },
  async set() { throw new Error('connect ECONNREFUSED 127.0.0.1:6381'); },
  async del() { throw new Error('connect ECONNREFUSED 127.0.0.1:6381'); },
  async scan() { throw new Error('connect ECONNREFUSED 127.0.0.1:6381'); },
});

describe('with no cache store configured (#272)', () => {
  it('queries straight through every time, and answers the same thing', async () => {
    const { client, calls } = fakeClient();
    const cache = cacheWith(client, () => false);
    let loads = 0;
    const loader = async () => { loads += 1; return { name: 'Mona', visits: 3 }; };
    const first = await cache.remember('org:a:patient:p1:profile', 60, loader);
    const second = await cache.remember('org:a:patient:p1:profile', 60, loader);
    expect(second).toEqual(first);
    expect(loads).toBe(2);
    expect(calls.get).toBe(0);
    expect(calls.set).toBe(0);
  });

  it('treats invalidation as a no-op instead of a call into a store that is not there', async () => {
    const { client, calls } = fakeClient();
    const cache = cacheWith(client, () => false);
    await expect(cache.forget('org:a:patient:p1:profile')).resolves.toBeUndefined();
    await expect(cache.invalidatePrefix('org:a:appt:b1:')).resolves.toBeUndefined();
    expect(calls.del).toBe(0);
    expect(calls.scan).toBe(0);
  });
});

describe('with a cache store configured (#272)', () => {
  it('still caches, and still invalidates', async () => {
    const { client, calls, store } = fakeClient();
    const cache = cacheWith(client, () => true);
    let loads = 0;
    const loader = async () => { loads += 1; return { name: 'Mona' }; };
    await cache.remember('org:a:patient:p1:profile', 60, loader);
    await cache.remember('org:a:patient:p1:profile', 60, loader);
    expect(loads).toBe(1);
    expect(store.size).toBe(1);
    await cache.forget('org:a:patient:p1:profile');
    expect(store.size).toBe(0);
    expect(calls.del).toBe(1);
  });

  it('clears a whole prefix with SCAN', async () => {
    const { client, store } = fakeClient();
    const cache = cacheWith(client, () => true);
    await cache.remember('org:a:appt:b1:today:2026-12-19', 60, async () => 1);
    await cache.remember('org:a:appt:b1:today:2026-12-20', 60, async () => 2);
    await cache.remember('org:a:slots:b1:x:2026-12-19:30', 60, async () => 3);
    await cache.invalidatePrefix('org:a:appt:b1:');
    expect([...store.keys()]).toEqual(['org:a:slots:b1:x:2026-12-19:30']);
  });
});

describe('with a store configured but unreachable (#272)', () => {
  it('degrades to a pass-through with a warning rather than throwing', async () => {
    const cache = cacheWith(brokenClient(), () => true);
    let loads = 0;
    const loader = async () => { loads += 1; return { name: 'Mona' }; };
    await expect(cache.remember('org:a:patient:p1:profile', 60, loader)).resolves.toEqual({ name: 'Mona' });
    await expect(cache.remember('org:a:patient:p1:profile', 60, loader)).resolves.toEqual({ name: 'Mona' });
    expect(loads).toBe(2);
    await expect(cache.forget('org:a:patient:p1:profile')).resolves.toBeUndefined();
    await expect(cache.invalidatePrefix('org:a:appt:b1:')).resolves.toBeUndefined();
  });
});
