import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_PRESETS, type CachePolicy } from '../../../api/cache/policy';
import { cacheStats, clear, enterScope, invalidate, MAX_ENTRIES, peek, put, resetCacheForTests, setCacheClock, watch } from '../../../api/cache/store';
import { CacheMissError, isConnectionFailure, prefetch, runStrategy, stableKey } from '../../../api/cache/strategies';

let clock = 1_000_000;
const advance = (ms: number) => {
  clock += ms;
};

const unreachable = () => Object.assign(new Error('down'), { isAxiosError: true, response: undefined });
const refused = () => Object.assign(new Error('nope'), { isAxiosError: true, response: { status: 403 } });

const policy = (overrides: Partial<CachePolicy>): CachePolicy => ({ ...CACHE_PRESETS.reference, ...overrides });

beforeEach(() => {
  clock = 1_000_000;
  setCacheClock(() => clock);
});
afterEach(() => resetCacheForTests());

describe('069 strategies', () => {
  it('cache-first: answers from memory while fresh, asks again once stale', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('one').mockResolvedValueOnce('two');
    const p = policy({ strategy: 'cache-first', freshFor: 1000, keepFor: 5000 });
    expect((await runStrategy({ key: 'k', policy: p, fetcher })).source).toBe('network');
    const second = await runStrategy({ key: 'k', policy: p, fetcher });
    expect(second).toMatchObject({ value: 'one', source: 'cache', stale: false });
    advance(1500);
    expect((await runStrategy({ key: 'k', policy: p, fetcher })).value).toBe('two');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('stale-while-revalidate: answers with the old value at once and refreshes behind', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const p = policy({ strategy: 'stale-while-revalidate', freshFor: 1000, keepFor: 60_000 });
    await runStrategy({ key: 'k', policy: p, fetcher });
    advance(2000);
    const quick = await runStrategy({ key: 'k', policy: p, fetcher });
    expect(quick).toMatchObject({ value: 'old', source: 'cache', stale: true });
    await vi.waitFor(() => expect(peek('k')?.value).toBe('new'));
  });

  it('network-first: always asks, falls back to the kept answer only when the service is unreachable', async () => {
    const p = policy({ strategy: 'network-first', freshFor: 0, keepFor: 60_000 });
    await runStrategy({ key: 'k', policy: p, fetcher: async () => 'kept' });
    const fallback = await runStrategy({ key: 'k', policy: p, fetcher: () => Promise.reject(unreachable()) });
    expect(fallback).toMatchObject({ value: 'kept', source: 'fallback', stale: true });
    await expect(runStrategy({ key: 'k', policy: p, fetcher: () => Promise.reject(refused()) })).rejects.toThrow('nope');
  });

  it('network-only: never keeps', async () => {
    const fetcher = vi.fn().mockResolvedValue('x');
    await runStrategy({ key: 'k', policy: CACHE_PRESETS.money, fetcher });
    await runStrategy({ key: 'k', policy: CACHE_PRESETS.money, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(peek('k')).toBeUndefined();
  });

  it('cache-only: answers from memory, fails when nothing is kept', async () => {
    const p = policy({ strategy: 'cache-only' });
    await expect(runStrategy({ key: 'k', policy: p, fetcher: async () => 'x' })).rejects.toBeInstanceOf(CacheMissError);
    put('k', 'kept', { tags: [], volatile: false, keepFor: 1000 });
    expect((await runStrategy({ key: 'k', policy: p, fetcher: async () => 'x' })).value).toBe('kept');
  });

  it('shares one request between callers asking for the same key at once', async () => {
    let resolve!: (v: string) => void;
    const fetcher = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    const p = policy({ strategy: 'cache-first' });
    const a = runStrategy({ key: 'k', policy: p, fetcher });
    const b = runStrategy({ key: 'k', policy: p, fetcher });
    resolve('v');
    expect((await a).value).toBe('v');
    expect((await b).value).toBe('v');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stores an answer that was on its way during a change as already stale', async () => {
    let resolve!: (v: string) => void;
    const p = policy({ strategy: 'cache-first', freshFor: 60_000 });
    const pending = runStrategy({ key: 'k', policy: p, tags: ['services'], fetcher: () => new Promise<string>((r) => (resolve = r)) });
    invalidate({ tags: ['services'] });
    resolve('before-change');
    await pending;
    expect(peek('k')?.stale).toBe(true);
    const fetcher = vi.fn().mockResolvedValue('after-change');
    expect((await runStrategy({ key: 'k', policy: p, tags: ['services'], fetcher })).value).toBe('after-change');
  });

  it('prefetch warms the store and never throws', async () => {
    await prefetch({ key: 'k', policy: CACHE_PRESETS.reference, fetcher: async () => 'warm' });
    expect(peek('k')?.value).toBe('warm');
    await expect(prefetch({ key: 'z', policy: CACHE_PRESETS.reference, fetcher: () => Promise.reject(new Error('x')) })).resolves.toBeUndefined();
  });
});

describe('069 store', () => {
  it('invalidates by tag, and every volatile answer on a non-background change', () => {
    put('a', 1, { tags: ['services'], volatile: false, keepFor: 10_000 });
    put('b', 2, { tags: ['patients'], volatile: true, keepFor: 10_000 });
    put('c', 3, { tags: ['roles'], volatile: false, keepFor: 10_000 });
    invalidate({ tags: ['services'], volatile: true });
    expect(peek('a')?.stale).toBe(true);
    expect(peek('b')?.stale).toBe(true);
    expect(peek('c')?.stale).toBe(false);
  });

  it('drops answers older than keepFor and the least recently used past the bound', () => {
    put('old', 1, { tags: [], volatile: false, keepFor: 100 });
    advance(200);
    expect(peek('old')).toBeUndefined();
    for (let i = 0; i <= MAX_ENTRIES; i += 1) put(`k${i}`, i, { tags: [], volatile: false, keepFor: 60_000 });
    expect(cacheStats().entries).toBe(MAX_ENTRIES);
    expect(peek('k0')).toBeUndefined();
  });

  it('forgets everything when the clinic or person changes', () => {
    enterScope('org1:u1');
    put('a', 1, { tags: [], volatile: false, keepFor: 10_000 });
    enterScope('org1:u1');
    expect(peek('a')).toBeDefined();
    enterScope('org2:u1');
    expect(peek('a')).toBeUndefined();
  });

  it('tells watchers why: an answer, a change, or everything forgotten', () => {
    const reasons: string[] = [];
    watch('a', { tags: ['services'], volatile: false }, (reason) => reasons.push(reason));
    put('a', 1, { tags: ['services'], volatile: false, keepFor: 10_000 });
    invalidate({ tags: ['services'] });
    clear();
    expect(reasons).toEqual(['answer', 'stale', 'cleared']);
  });
});

describe('069 helpers', () => {
  it('only an unreachable service counts as a connection failure', () => {
    expect(isConnectionFailure(unreachable())).toBe(true);
    expect(isConnectionFailure({ isAxiosError: true, response: { status: 503 } })).toBe(true);
    expect(isConnectionFailure(refused())).toBe(false);
    expect(isConnectionFailure({ status: 0 })).toBe(true);
    expect(isConnectionFailure({ status: 422 })).toBe(false);
    expect(isConnectionFailure(new Error('x'))).toBe(false);
  });

  it('keys ignore object key order and undefined values', () => {
    expect(stableKey({ b: 1, a: 2, c: undefined })).toBe(stableKey({ a: 2, b: 1 }));
    expect(stableKey(['p', { q: 'x' }])).not.toBe(stableKey(['p', { q: 'y' }]));
  });
});
