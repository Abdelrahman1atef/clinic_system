import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useScrollSpy } from '../../hooks/useScrollSpy';

type Cb = (entries: Partial<IntersectionObserverEntry>[]) => void;

describe('useScrollSpy', () => {
  const observed: Element[] = [];
  let callback: Cb = () => undefined;
  let options: IntersectionObserverInit | undefined;
  const disconnect = vi.fn();

  beforeEach(() => {
    observed.length = 0;
    disconnect.mockClear();
    ['s-a', 's-b'].forEach((id) => {
      const el = document.createElement('section');
      el.id = id;
      document.body.appendChild(el);
    });
    class FakeObserver {
      constructor(cb: Cb, opts?: IntersectionObserverInit) {
        callback = cb;
        options = opts;
      }
      observe = (el: Element) => observed.push(el);
      disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('returns the top-most intersecting id and builds rootMargin from the offset', () => {
    const { result } = renderHook(() => useScrollSpy(['s-a', 's-b'], 120));
    expect(result.current).toBe('s-a');
    expect(options?.rootMargin).toBe('-120px 0px -60% 0px');
    expect(observed.map((e) => e.id)).toEqual(['s-a', 's-b']);
    act(() => {
      callback([
        { isIntersecting: true, target: observed[1], boundingClientRect: { top: 300 } as DOMRect },
        { isIntersecting: true, target: observed[0], boundingClientRect: { top: 80 } as DOMRect },
      ]);
    });
    expect(result.current).toBe('s-a');
    act(() => {
      callback([{ isIntersecting: true, target: observed[1], boundingClientRect: { top: 10 } as DOMRect }]);
    });
    expect(result.current).toBe('s-b');
  });

  it('disconnects on unmount', () => {
    const { unmount } = renderHook(() => useScrollSpy(['s-a'], 0));
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('returns the first id without IntersectionObserver', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('IntersectionObserver', undefined);
    const { result } = renderHook(() => useScrollSpy(['s-a', 's-b'], 0));
    expect(result.current).toBe('s-a');
  });
});
