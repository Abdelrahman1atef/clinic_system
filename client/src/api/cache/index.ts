/**
 * 069 (client data cache): the public face of the cache. Views read through `useCachedQuery` (hooks/useCachedQuery.ts)
 * or through the API helpers (the API client keeps the reads listed in `routes.ts` by itself); this module adds the
 * helper that picks a fetching method, and the few calls a screen may need by hand.
 */
import { applyChange } from './changes';
import { clear, resetCacheForTests } from './store';

export { CACHE_PRESETS, choosePolicy, resolvePolicy, keepsAnswers } from './policy';
export type { CachePolicy, CachePresetName, CacheStrategy, DataTraits, PolicyChoice, PolicyInput } from './policy';
export { CACHED_ROUTES, routeCacheFor, tagsForWrite } from './routes';
export { CacheMissError, isConnectionFailure } from './strategies';
export type { CacheOutcome, CacheSource } from './strategies';
export { cacheStats } from './store';

/** Marks the answers built from these resources stale, here and in the person's other tabs (e.g. after a change made elsewhere). */
export const invalidateCache = (tags: readonly string[]): void => applyChange({ tags });

/** Forgets every kept answer in this tab (sign-out, a session that ended). */
export const clearDataCache = (): void => clear();

export { resetCacheForTests };
