import { useCallback, useEffect, useRef, useState } from 'react';
import { currentCacheScope } from '../api/client';
import { keepsAnswers, resolvePolicy, type CachePolicy, type CacheStrategy, type PolicyInput } from '../api/cache/policy';
import { inspect, now, peek, watch } from '../api/cache/store';
import { CacheMissError, prefetch, runStrategy, stableKey, type CacheSource } from '../api/cache/strategies';

/**
 * 069 (client data cache): a view's read with a fetching method. The view names a preset (`'record'`, `'list'`, `'live'`,
 * `'money'`, ...), passes a policy, or describes its data and lets `choosePolicy` pick:
 *
 *   const { data, loading, refreshing, refresh } = useCachedQuery(['patient', id], () => patientsApi.get(id), { policy: 'record', tags: ['patients'] });
 *   const today = useCachedQuery(['today', date], () => appointmentsApi.today(date), { policy: { changes: 'constantly', staleRisk: 'low' } });
 *
 * - A kept answer the policy may show is on screen from the first render (no spinner when coming back to a screen).
 * - A saved change to the view's resource (its `tags`), or to anything for a volatile policy, asks again by itself.
 * - `refresh()` always asks the network (the kept answer stays on screen while it does).
 * - The answer is shared by every view with the same key: treat it as read-only.
 */

export interface CachedQueryOptions {
  /** The fetching method: a preset name, a policy, or the data's traits. Default `'record'`. */
  policy?: PolicyInput;
  /** The resources the answer is built from (`patients`, `appointments` ...): a change to one asks again. */
  tags?: readonly string[];
  /** `false` waits (nothing is fetched) — e.g. until an id is known. */
  enabled?: boolean;
}

export interface CachedQuery<T> {
  data: T | undefined;
  error: unknown;
  /** Nothing to show yet: the first answer is on its way. */
  loading: boolean;
  /** An answer is shown and a newer one is on its way. */
  refreshing: boolean;
  /** Where the shown answer came from (`fallback` = kept, because the service could not be reached). */
  source: CacheSource | null;
  /** The shown answer is older than its policy's freshness or was made stale by a change. */
  stale: boolean;
  /** Asks the network now. */
  refresh: () => void;
}

interface State<T> {
  key: string | null;
  data?: T;
  error?: unknown;
  source: CacheSource | null;
  storedAt: number;
  stale: boolean;
  loading: boolean;
  refreshing: boolean;
}

const EMPTY: State<never> = { key: null, source: null, storedAt: 0, stale: false, loading: false, refreshing: false };
/** A policy that keeps nothing (money) asks again on focus only after this long. */
const MIN_FOCUS_GAP_MS = 5_000;

/** Methods that put a kept answer on screen before the network answers. */
const SHOWS_KEPT: readonly CacheStrategy[] = ['stale-while-revalidate', 'cache-only'];

const isFresh = (storedAt: number, stale: boolean, policy: CachePolicy) => !stale && now() - storedAt < policy.freshFor;

/** The kept answer the policy lets a view show before (or instead of) asking the network. */
const keptFor = <T>(key: string, policy: CachePolicy, touch: boolean) => {
  if (!keepsAnswers(policy)) return undefined;
  const entry = touch ? peek<T>(key) : inspect<T>(key);
  if (!entry) return undefined;
  const fresh = isFresh(entry.storedAt, entry.stale, policy);
  if (SHOWS_KEPT.includes(policy.strategy) || (policy.strategy === 'cache-first' && fresh)) return { entry, fresh };
  return undefined;
};

/** The key a query is kept under: whose and where (clinic, person, branch, language) plus the view's own key. */
export const queryKeyOf = (key: readonly unknown[]): string => `query|${currentCacheScope()}|${stableKey(key)}`;

export const useCachedQuery = <T>(key: readonly unknown[] | null, fetcher: () => Promise<T>, options: CachedQueryOptions = {}): CachedQuery<T> => {
  const { enabled = true } = options;
  const policyInput = options.policy ?? 'record';
  const policySignature = stableKey(policyInput);
  const tags = options.tags ?? [];
  const tagsSignature = tags.join('|');
  const fullKey = key && enabled ? queryKeyOf(key) : null;

  const [state, setState] = useState<State<T>>(EMPTY);
  const [nonce, setNonce] = useState(0);
  const fetcherRef = useRef(fetcher);
  const forceRef = useRef(false);
  const lastAskedRef = useRef(0);

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    if (!fullKey) return;
    const policy = resolvePolicy(policyInput);
    const forced = forceRef.current;
    forceRef.current = false;
    let active = true;

    const kept = keptFor<T>(fullKey, policy, true);
    if (policy.strategy === 'cache-only') {
      setState(kept ? { ...EMPTY, key: fullKey, data: kept.entry.value, source: 'cache', storedAt: kept.entry.storedAt, stale: !kept.fresh } : { ...EMPTY, key: fullKey, error: new CacheMissError(fullKey) });
      return;
    }
    if (kept?.fresh && !forced) {
      setState({ ...EMPTY, key: fullKey, data: kept.entry.value, source: 'cache', storedAt: kept.entry.storedAt });
      return;
    }

    // Whatever the method, one request now: the network first (a kept answer only if it cannot be reached), or the network only.
    setState((prev) => {
      const shown = kept ? { data: kept.entry.value, source: 'cache' as const, storedAt: kept.entry.storedAt, stale: true } : prev.key === fullKey && prev.data !== undefined ? prev : null;
      return shown
        ? { ...EMPTY, key: fullKey, data: shown.data, source: shown.source, storedAt: shown.storedAt, stale: shown.stale, refreshing: true }
        : { ...EMPTY, key: fullKey, loading: true };
    });
    lastAskedRef.current = now();
    runStrategy<T>({
      key: fullKey,
      policy: { ...policy, strategy: policy.strategy === 'network-only' ? 'network-only' : 'network-first' },
      tags,
      fetcher: () => fetcherRef.current(),
    })
      .then((outcome) => {
        if (active) setState({ ...EMPTY, key: fullKey, data: outcome.value, source: outcome.source, storedAt: outcome.storedAt, stale: outcome.stale });
      })
      .catch((error: unknown) => {
        if (active) setState((prev) => ({ ...(prev.key === fullKey ? prev : EMPTY), key: fullKey, error, loading: false, refreshing: false }));
      });
    return () => {
      active = false;
    };
    // policyInput and tags are read through their signatures: a new object with the same content must not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullKey, policySignature, tagsSignature, nonce]);

  // Another view kept a newer answer under the same key → show it; a change made it stale → ask again.
  useEffect(() => {
    if (!fullKey) return;
    const policy = resolvePolicy(policyInput);
    return watch(fullKey, { tags, volatile: policy.volatile }, (reason) => {
      if (reason === 'cleared') return; // sign-out or another clinic: the screen is going away, never ask on its behalf
      const entry = keepsAnswers(policy) ? inspect<T>(fullKey) : undefined;
      if (reason === 'answer' && entry && !entry.stale) {
        setState((prev) =>
          prev.key === fullKey && prev.storedAt >= entry.storedAt ? prev : { ...EMPTY, key: fullKey, data: entry.value, source: 'network', storedAt: entry.storedAt }
        );
        return;
      }
      if (reason === 'stale') setNonce((n) => n + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullKey, policySignature, tagsSignature]);

  // Back in view: ask again when the answer is no longer fresh (policies with `revalidateOnFocus`).
  useEffect(() => {
    if (!fullKey || typeof document === 'undefined') return;
    const policy = resolvePolicy(policyInput);
    if (!policy.revalidateOnFocus) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const entry = keepsAnswers(policy) ? inspect<T>(fullKey) : undefined;
      const due = entry ? !isFresh(entry.storedAt, entry.stale, policy) : now() - lastAskedRef.current >= Math.max(policy.freshFor, MIN_FOCUS_GAP_MS);
      if (due) setNonce((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullKey, policySignature]);

  const refresh = useCallback(() => {
    forceRef.current = true;
    setNonce((n) => n + 1);
  }, []);

  // First render of a key (before the effect): a kept answer the policy may show is on screen at once.
  if (fullKey && state.key !== fullKey) {
    const policy = resolvePolicy(policyInput);
    const kept = keptFor<T>(fullKey, policy, false);
    if (kept) return { data: kept.entry.value, error: undefined, loading: false, refreshing: !kept.fresh, source: 'cache', stale: !kept.fresh, refresh };
    return { data: undefined, error: undefined, loading: true, refreshing: false, source: null, stale: false, refresh };
  }
  return {
    data: fullKey ? state.data : undefined,
    error: fullKey ? state.error : undefined,
    loading: !!fullKey && state.loading,
    refreshing: !!fullKey && state.refreshing,
    source: fullKey ? state.source : null,
    stale: !!fullKey && state.stale,
    refresh,
  };
};

/** Warms a query before its view opens (e.g. on hover over a link to a patient). Never throws. */
export const prefetchQuery = <T>(key: readonly unknown[], fetcher: () => Promise<T>, options: Pick<CachedQueryOptions, 'policy' | 'tags'> = {}): Promise<void> =>
  prefetch<T>({ key: queryKeyOf(key), policy: resolvePolicy(options.policy ?? 'record'), fetcher, tags: options.tags ?? [] });
