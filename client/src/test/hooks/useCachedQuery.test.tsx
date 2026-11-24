import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { invalidateCache } from '../../api/cache';
import { CACHE_PRESETS } from '../../api/cache/policy';
import { prefetchQuery, useCachedQuery } from '../../hooks/useCachedQuery';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('069 useCachedQuery', () => {
  it('loads once, then a second view of the same key shows the kept answer on its first render', async () => {
    const fetcher = vi.fn().mockResolvedValue({ name: 'Sara' });
    const first = renderHook(() => useCachedQuery(['patient', 'p1'], fetcher, { policy: 'record' }));
    expect(first.result.current.loading).toBe(true);
    await waitFor(() => expect(first.result.current.data).toEqual({ name: 'Sara' }));
    expect(first.result.current.source).toBe('network');

    const second = renderHook(() => useCachedQuery(['patient', 'p1'], fetcher, { policy: 'record' }));
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.data).toEqual({ name: 'Sara' });
    expect(second.result.current.source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stale-while-revalidate keeps the old answer on screen while a newer one loads', async () => {
    await prefetchQuery(['list'], async () => ['old'], { policy: { ...CACHE_PRESETS.list, freshFor: 0 } });
    const next = deferred<string[]>();
    const { result } = renderHook(() => useCachedQuery(['list'], () => next.promise, { policy: { ...CACHE_PRESETS.list, freshFor: 0 } }));
    expect(result.current.data).toEqual(['old']);
    await waitFor(() => expect(result.current.refreshing).toBe(true));
    await act(async () => next.resolve(['new']));
    await waitFor(() => expect(result.current.data).toEqual(['new']));
    expect(result.current.refreshing).toBe(false);
  });

  it('asks again by itself when a change touches its tags', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(['a']).mockResolvedValueOnce(['a', 'b']);
    const { result } = renderHook(() => useCachedQuery(['services'], fetcher, { policy: 'reference', tags: ['services'] }));
    await waitFor(() => expect(result.current.data).toEqual(['a']));
    act(() => invalidateCache(['roles']));
    expect(fetcher).toHaveBeenCalledTimes(1);
    act(() => invalidateCache(['services']));
    await waitFor(() => expect(result.current.data).toEqual(['a', 'b']));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('money is never kept: every view asks the network', async () => {
    const fetcher = vi.fn().mockResolvedValue({ balance: '10.00' });
    const one = renderHook(() => useCachedQuery(['balance', 'p1'], fetcher, { policy: { changes: 'often', staleRisk: 'high' } }));
    await waitFor(() => expect(one.result.current.data).toEqual({ balance: '10.00' }));
    const two = renderHook(() => useCachedQuery(['balance', 'p1'], fetcher, { policy: 'money' }));
    expect(two.result.current.data).toBeUndefined();
    await waitFor(() => expect(two.result.current.data).toEqual({ balance: '10.00' }));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('live data shows the last answer, marked as a fallback, when the service cannot be reached', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(['queue']).mockRejectedValueOnce({ status: 503 });
    const { result } = renderHook(() => useCachedQuery(['today'], fetcher, { policy: 'live' }));
    await waitFor(() => expect(result.current.data).toEqual(['queue']));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.source).toBe('fallback'));
    expect(result.current.data).toEqual(['queue']);
    expect(result.current.stale).toBe(true);
    expect(result.current.error).toBeUndefined();
  });

  it('a refusal is shown as an error, never hidden behind a kept answer', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(['queue']).mockRejectedValueOnce({ status: 403 });
    const { result } = renderHook(() => useCachedQuery(['today'], fetcher, { policy: 'live' }));
    await waitFor(() => expect(result.current.data).toEqual(['queue']));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toEqual({ status: 403 }));
  });

  it('refresh asks the network even when the kept answer is fresh', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const { result } = renderHook(() => useCachedQuery(['n'], fetcher, { policy: 'reference' }));
    await waitFor(() => expect(result.current.data).toBe(1));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.data).toBe(2));
  });

  it('waits while disabled or without a key', () => {
    const fetcher = vi.fn().mockResolvedValue(1);
    const { result } = renderHook(() => useCachedQuery(null, fetcher));
    renderHook(() => useCachedQuery(['x'], fetcher, { enabled: false }));
    expect(result.current.loading).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
