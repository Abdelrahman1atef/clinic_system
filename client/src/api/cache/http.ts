/**
 * 069 (client data cache): the API client's cached adapter. It sits where the network request is made — under the
 * client's interceptors — so the session refresh, the branch and language headers, the retries and the error handling
 * stay exactly as they are; a kept answer simply skips the network.
 *
 * - A read listed in `routes.ts`, or one that passes `cache`, runs its policy; every other read goes to the network.
 * - A successful write (or one whose outcome is unknown because the service was unreachable) makes stale what it touched.
 * - The answer is kept as the raw text the server sent, so every caller parses its own copy (nobody can change another's).
 */
import { noteWrite } from './changes';
import { keepsAnswers, resolvePolicy, type PolicyInput } from './policy';
import { pathOf, resourceOf, routeCacheFor } from './routes';
import { enterScope } from './store';
import { isCancelled, isConnectionFailure, runStrategy, stableKey, type CacheSource } from './strategies';

/** The part of a request the cache reads (the API client's request config satisfies it). */
export interface CacheableRequest {
  method?: string;
  url?: string;
  params?: unknown;
  responseType?: string;
  /** 069: this read's policy — a preset name, a policy or data traits; `false` = always the network, nothing kept. */
  cache?: PolicyInput | false;
}

export interface CacheInfo {
  source: CacheSource;
  storedAt: number;
  stale: boolean;
}

export interface AdapterResponse {
  data: unknown;
  status: number;
  statusText: string;
  headers: unknown;
  config: unknown;
  request?: unknown;
  /** 069: how a cached read was served (absent on reads that went to the network as before, and on writes). */
  cacheInfo?: CacheInfo;
}

export type Adapter<C> = (config: C) => Promise<AdapterResponse>;

export interface HttpCacheContext {
  /** The signed-in clinic and person (and support session): a different value never shares an answer. */
  identity: () => string;
  /** What else changes an answer: the active branch and the language. */
  variant: () => string;
}

interface Snapshot {
  data: unknown;
  status: number;
  statusText: string;
  headers: unknown;
}

const OBJECT_SIZE = 2_000;

/** Text is never changed in place; a parsed body (a test double, an adapter that parses) is copied for each caller. */
const copyOf = (data: unknown): unknown => {
  if (data === null || typeof data !== 'object') return data;
  try {
    return structuredClone(data);
  } catch {
    return data;
  }
};

const wantsFresh = (params: unknown): boolean => !!params && typeof params === 'object' && !!(params as { fresh?: unknown }).fresh;

const policyFor = (config: CacheableRequest) => {
  if (config.cache === false) return null;
  if (config.responseType && config.responseType !== 'json') return null; // files and blobs: never kept here
  if (wantsFresh(config.params)) return null; // a caller asking the server to recompute
  const route = routeCacheFor(config.url);
  const policy = config.cache !== undefined ? resolvePolicy(config.cache) : route?.policy;
  if (!policy || !keepsAnswers(policy)) return null;
  return { policy, tags: route?.tags ?? [resourceOf(config.url)] };
};

export const cacheKeyOf = (config: CacheableRequest, context: HttpCacheContext): string =>
  `http|${context.identity()}|${context.variant()}|${pathOf(config.url)}|${stableKey(config.params ?? {})}`;

export const cachedAdapter =
  <C extends CacheableRequest>(base: Adapter<C>, context: HttpCacheContext): Adapter<C> =>
  async (config) => {
    const method = (config.method ?? 'get').toLowerCase();
    if (method === 'head' || method === 'options') return base(config);
    if (method !== 'get') {
      // The scope the change is shared under with the other tabs, even when this tab has kept nothing yet.
      enterScope(context.identity());
      try {
        const response = await base(config);
        noteWrite(config.url);
        return response;
      } catch (error) {
        // No answer: the change may have gone through — treat it as made (an extra refresh costs little).
        if (isConnectionFailure(error)) noteWrite(config.url);
        throw error;
      }
    }

    const chosen = policyFor(config);
    if (!chosen) return base(config);
    const identity = context.identity();
    enterScope(identity);
    const outcome = await runStrategy<Snapshot>({
      key: cacheKeyOf(config, context),
      policy: chosen.policy,
      tags: chosen.tags,
      fetcher: async () => {
        const { data, status, statusText, headers } = await base(config);
        return { data: copyOf(data), status, statusText, headers };
      },
      sizeOf: (snapshot) => (typeof snapshot.data === 'string' ? snapshot.data.length : OBJECT_SIZE),
      // #249: an answer the caller abandoned is not a reason to serve a kept one - that is how a cancelled request told the clinic it was
      // reading saved data. A write is unchanged: a cancelled write may still have gone through, so it invalidates as before.
      canFallBack: (error) => !isCancelled(error) && isConnectionFailure(error),
    });
    const { data, status, statusText, headers } = outcome.value;
    return {
      data: copyOf(data),
      status,
      statusText,
      headers,
      config,
      request: undefined,
      cacheInfo: { source: outcome.source, storedAt: outcome.storedAt, stale: outcome.stale },
    };
  };
