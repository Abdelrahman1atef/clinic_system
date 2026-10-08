import { describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useReport } from '../../../components/reports/useReport';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/** 025 contracts/ui.md (*useReport*): loading, error, data, refresh(fresh) and stale answers dropped. */
describe('useReport', () => {
  it('loads on mount and reports loading, then the data', async () => {
    const loader = vi.fn().mockResolvedValue({ n: 1 });
    const { result } = renderHook(() => useReport(loader, ['a']));
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(loader).toHaveBeenCalledWith(false);
  });

  it('reloads when a dependency changes', async () => {
    const loader = vi.fn().mockImplementation(async () => ({ at: loader.mock.calls.length }));
    const { result, rerender } = renderHook(({ dep }) => useReport(loader, [dep]), { initialProps: { dep: 'a' } });
    await waitFor(() => expect(result.current.data).toEqual({ at: 1 }));
    rerender({ dep: 'a' });
    expect(loader).toHaveBeenCalledTimes(1);
    rerender({ dep: 'b' });
    await waitFor(() => expect(result.current.data).toEqual({ at: 2 }));
  });

  it('refresh asks for fresh figures by default', async () => {
    const loader = vi.fn().mockResolvedValue({ n: 1 });
    const { result } = renderHook(() => useReport(loader, []));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.refresh());
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(true));
    act(() => result.current.refresh(false));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(false));
  });

  it('keeps the last figures when a reload fails, with the error', async () => {
    const boom = new Error('down');
    const loader = vi.fn().mockResolvedValueOnce({ n: 1 }).mockRejectedValueOnce(boom);
    const { result } = renderHook(() => useReport(loader, []));
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toBe(boom));
    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.loading).toBe(false);
  });

  it('drops an older answer that arrives after a newer one', async () => {
    const first = deferred<{ n: number }>();
    const second = deferred<{ n: number }>();
    const loader = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ dep }) => useReport(loader, [dep]), { initialProps: { dep: 'a' } });
    rerender({ dep: 'b' });
    await act(async () => second.resolve({ n: 2 }));
    expect(result.current.data).toEqual({ n: 2 });
    await act(async () => first.resolve({ n: 1 }));
    expect(result.current.data).toEqual({ n: 2 });
    expect(result.current.loading).toBe(false);
  });

  it('does not load while disabled, and loads once enabled', async () => {
    const loader = vi.fn().mockResolvedValue({ n: 1 });
    const { result, rerender } = renderHook(({ enabled }) => useReport(loader, [], { enabled }), { initialProps: { enabled: false } });
    expect(result.current.loading).toBe(false);
    expect(loader).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
  });
});
