import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';

/**
 * 025 contracts/ui.md (*useReport*): loads a report answer and reloads it when its filters change — `loading`, the
 * `error` of the latest request, the `data` (kept on screen while a reload runs or after a reload fails) and
 * `refresh(fresh)` (*Refresh* recomputes on the server with `fresh=true`). Only the latest request may set the state:
 * an older answer arriving late (the filters changed meanwhile) is dropped, and nothing is set after unmount.
 *
 * `deps` are the filters (strings, numbers, booleans, `null` — compared by value).
 */
export interface ReportState<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  refresh: (fresh?: boolean) => void;
}

interface Settled<T> {
  data: T | null;
  error: unknown;
  /** The request (filters + refresh count) the state answers. */
  key: string | null;
}

export const useReport = <T>(loader: (fresh: boolean) => Promise<T>, deps: DependencyList, options: { enabled?: boolean } = {}): ReportState<T> => {
  const enabled = options.enabled ?? true;
  const loaderRef = useRef(loader);
  const freshRef = useRef(false);
  const [token, setToken] = useState(0);
  const [settled, setSettled] = useState<Settled<T>>({ data: null, error: null, key: null });
  const key = `${token}|${JSON.stringify(deps)}`;

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const fresh = freshRef.current;
    freshRef.current = false;
    loaderRef.current(fresh).then(
      (data) => {
        if (current) setSettled({ data, error: null, key });
      },
      (error: unknown) => {
        if (current) setSettled((previous) => ({ data: previous.data, error, key }));
      }
    );
    return () => {
      current = false;
    };
  }, [enabled, key]);

  const refresh = useCallback((fresh = true) => {
    freshRef.current = fresh;
    setToken((n) => n + 1);
  }, []);

  return {
    data: settled.data,
    loading: enabled && settled.key !== key,
    error: settled.key === key ? settled.error : null,
    refresh,
  };
};
