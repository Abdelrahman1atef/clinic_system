import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import fallback from '../src/data/snapshot.fallback.json';
import { fetchRegistry, useLiveRegistry } from '../src/islands/registry';
import type { Snapshot } from '../src/data/site';

/** 033 (T010; MVP v1.28 G27): the live registry replaces the snapshot only with a well-formed answer, in time. */
const snapshot = fallback as unknown as Snapshot;
const answer = (data: unknown, status = 200) => new Response(JSON.stringify({ status: 'success', data }), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fetchRegistry', () => {
  it('returns a well-formed registry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(snapshot.specialties)));
    expect(await fetchRegistry('http://api.test/')).toEqual(snapshot.specialties);
    expect(fetch).toHaveBeenCalledWith('http://api.test/api/public/specialties', expect.objectContaining({ headers: { Accept: 'application/json' } }));
  });

  it('returns null for a bad shape, an error status or no network', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ regions: [], specialties: [{ slug: 'x' }] })));
    expect(await fetchRegistry('http://api.test')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => answer(snapshot.specialties, 503)));
    expect(await fetchRegistry('http://api.test')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await fetchRegistry('http://api.test')).toBeNull();
  });
});

describe('useLiveRegistry', () => {
  it('starts from the snapshot and swaps in the live registry at the first interaction', async () => {
    const live = structuredClone(snapshot.specialties);
    live.specialties[0].name = 'Live name';
    vi.stubGlobal('fetch', vi.fn(async () => answer(live)));
    const { result } = renderHook(() => useLiveRegistry(snapshot, 'http://api.test'));
    expect(result.current).toBe(snapshot);
    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    await waitFor(() => expect(result.current.specialties.specialties[0].name).toBe('Live name'));
    expect(result.current.plans).toBe(snapshot.plans);
  });

  it('keeps the snapshot when the API is too slow', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
    );
    const { result } = renderHook(() => useLiveRegistry(snapshot, 'http://api.test'));
    act(() => {
      window.dispatchEvent(new Event('keydown'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(result.current).toBe(snapshot);
  });

  it('reads nothing without an API address', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderHook(() => useLiveRegistry(snapshot, ''));
    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
