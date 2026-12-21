/**
 * 069 (client data cache): the five fetching methods of `policy.ts`, run against the store. Shared by the API client's
 * cached adapter (`http.ts`) and the `useCachedQuery` hook, so both behave the same way for the same policy.
 */
import { keepsAnswers, type CachePolicy } from './policy';
import { dedupe, now, peek, put, type CacheEntry } from './store';

/** Where an answer came from: the network, a kept answer, or a kept answer shown because the network was unreachable. */
export type CacheSource = 'network' | 'cache' | 'fallback';

export interface CacheOutcome<T> {
  value: T;
  source: CacheSource;
  storedAt: number;
  /** The answer is older than the policy's `freshFor` (or a change made it stale): a refresh may be on its way. */
  stale: boolean;
}

/** `cache-only` found nothing usable. */
export class CacheMissError extends Error {
  readonly key: string;

  constructor(key: string) {
    super('cache_miss');
    this.name = 'CacheMissError';
    this.key = key;
  }
}

/**
 * Only an unreachable service justifies showing a kept answer instead of an error: no answer at all, or 502 / 503 / 504
 * (a deploy restarting the API). A refusal (401, 403, 404, 409, 422 ...) is a real answer and is never hidden.
 * Accepts both a raw HTTP error (`response.status`) and the API client's `ApiError` (`status`, 0 = no network).
 */
/**
 * #249: the client abandoned this request - an unmount, a newer request replacing an older one, a navigation - so its failure says nothing
 * about the service. Axios marks its own cancellations `__CANCEL__`; the code is there for the shapes that only carry that.
 */
export const isCancelled = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const err = error as { __CANCEL__?: boolean; code?: string };
  return err.__CANCEL__ === true || err.code === 'ERR_CANCELED';
};

export const isConnectionFailure = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const err = error as { isAxiosError?: boolean; response?: { status?: number }; status?: unknown };
  if (err.isAxiosError) return !err.response || [502, 503, 504].includes(err.response.status ?? 0);
  return typeof err.status === 'number' && [0, 502, 503, 504].includes(err.status);
};

export interface StrategyRequest<T> {
  key: string;
  policy: CachePolicy;
  fetcher: () => Promise<T>;
  tags?: readonly string[];
  /** The size counted for an answer (defaults: a string's length, else a fixed estimate). */
  sizeOf?: (value: T) => number;
  /** Whether a failure may be answered with a kept answer (default `isConnectionFailure`). */
  canFallBack?: (error: unknown) => boolean;
}

const isFresh = (entry: CacheEntry, policy: CachePolicy) => !entry.stale && now() - entry.storedAt < policy.freshFor;

const fromEntry = <T>(entry: CacheEntry<T>, policy: CachePolicy, source: CacheSource = 'cache'): CacheOutcome<T> => ({
  value: entry.value,
  source,
  storedAt: entry.storedAt,
  stale: source === 'fallback' || !isFresh(entry, policy),
});

/** Asks the network (one request per key at a time) and keeps the answer when the policy keeps answers. */
const load = <T>(request: StrategyRequest<T>): Promise<CacheOutcome<T>> => {
  const { key, policy, fetcher } = request;
  const tags = request.tags ?? [];
  return dedupe(key, { tags, volatile: policy.volatile }, async (changedSince) => {
    const value = await fetcher();
    const storedAt = now();
    if (keepsAnswers(policy)) {
      put(key, value, { tags, volatile: policy.volatile, keepFor: policy.keepFor, size: request.sizeOf?.(value) }, changedSince());
    }
    return { value, source: 'network', storedAt, stale: false };
  });
};

/** `load`, but a connection failure is answered with the kept answer when there is one the policy may still show. */
const loadOrFallBack = async <T>(request: StrategyRequest<T>): Promise<CacheOutcome<T>> => {
  try {
    return await load(request);
  } catch (error) {
    const canFallBack = request.canFallBack ?? isConnectionFailure;
    const entry = keepsAnswers(request.policy) ? peek<T>(request.key) : undefined;
    if (entry && canFallBack(error)) return fromEntry(entry, request.policy, 'fallback');
    throw error;
  }
};

/** Runs the request's policy. `stale-while-revalidate` answers at once and refreshes in the background. */
export const runStrategy = async <T>(request: StrategyRequest<T>): Promise<CacheOutcome<T>> => {
  const { policy } = request;
  switch (policy.strategy) {
    case 'network-only': {
      const value = await request.fetcher();
      return { value, source: 'network', storedAt: now(), stale: false };
    }
    case 'network-first':
      return loadOrFallBack(request);
    case 'cache-first': {
      const entry = peek<T>(request.key);
      if (entry && isFresh(entry, policy)) return fromEntry(entry, policy);
      return loadOrFallBack(request);
    }
    case 'stale-while-revalidate': {
      const entry = peek<T>(request.key);
      if (!entry) return loadOrFallBack(request);
      if (!isFresh(entry, policy)) void load(request).catch(() => undefined);
      return fromEntry(entry, policy);
    }
    case 'cache-only': {
      const entry = peek<T>(request.key);
      if (!entry) throw new CacheMissError(request.key);
      return fromEntry(entry, policy);
    }
  }
};

/** Warms the store before a view needs it (e.g. on hover over a link). Never throws. */
export const prefetch = async <T>(request: StrategyRequest<T>): Promise<void> => {
  if (!keepsAnswers(request.policy)) return;
  const entry = peek<T>(request.key);
  if (entry && isFresh(entry, request.policy)) return;
  await load(request).catch(() => undefined);
};

/** A stable text form of a key or request parameters: object keys sorted, `undefined` dropped (as the API client drops them). */
export const stableKey = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) => {
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return Object.fromEntries(Object.entries(inner as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return inner;
  }) ?? '';
