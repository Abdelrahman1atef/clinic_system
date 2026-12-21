import redis from '../config/redis';
import { env } from '../config/env';
import { logger } from '../config/logger';

export interface RememberOptions {
  /** 025 research R7 (FR-033 *Refresh*): skip the read and recompute; the new value still replaces the cached one. */
  fresh?: boolean;
}

/** The four commands the cache uses - `ioredis` satisfies this; a test passes a fake. */
export interface CacheClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', ttl: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  scan(cursor: string, mode: 'MATCH', pattern: string, mode2: 'COUNT', count: number): Promise<[string, string[]]>;
}

/** Whether a cache store is configured at all. `CACHE_STORE=none` is the local profile: no Redis, and no cache to miss. */
const configured = (): boolean => env.CACHE_STORE !== 'none';

/**
 * #360: the same question, for the modules that keep their own cache beside this one (`entitlement.service`, `announcement.service`). They called `redis`
 * directly and were the reason a clinic with no Redis could not sign in: the call sat through ioredis's reconnects and `POST /auth/login` outlived its client's
 * timeout. A module with its own cache asks this before it touches the client, so the answer is "compute it, do not cache it" rather than "wait".
 */
export const cacheConfigured = (): boolean => configured();

/**
 * Small read-through cache on the shared Redis client (spec §8 "Redis Caching Strategy"). A cache failure never
 * fails the request — the loader result is returned regardless. 026 (R17/R25): `CACHE_BYPASS` (development only)
 * skips the cached read so performance timing measures the real query; the value is still written back.
 *
 * 079 (#272): **a cache is not a dependency, and it is the one surface that must not fail closed.** With `CACHE_STORE=none` - the local profile, which has no
 * Redis - every read goes straight to the database and nothing is written: correctness kept, latency paid. A store that is configured but unreachable degrades
 * the same way, through the catches below, with a logged warning. The opposite rule lives in `shared/lock.ts`, where a missing store refuses the operation,
 * because a lock that silently does nothing lets two billing runs overlap and a cache that silently does nothing costs a query.
 */
export const cacheWith = (client: CacheClient, isConfigured: () => boolean = configured) => {
  const remember = async <T>(key: string, ttlSeconds: number, loader: () => Promise<T>, options: RememberOptions = {}): Promise<T> => {
    if (!isConfigured()) return loader();
    if (!options.fresh && !env.CACHE_BYPASS) {
      try {
        const hit = await client.get(key);
        if (hit) return JSON.parse(hit) as T;
      } catch (err) {
        logger.warn('Cache read failed', { key, error: (err as Error).message });
      }
    }
    const value = await loader();
    try {
      await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (err) {
      logger.warn('Cache write failed', { key, error: (err as Error).message });
    }
    return value;
  };

  /** Deletes one key (a cache failure is logged, never thrown; with no store there is nothing to delete). */
  const forget = async (key: string): Promise<void> => {
    if (!isConfigured()) return;
    try {
      await client.del(key);
    } catch (err) {
      logger.warn('Cache invalidation failed', { key, error: (err as Error).message });
    }
  };

  /** Deletes every key starting with `prefix` (SCAN-based, safe on large keyspaces). */
  const invalidatePrefix = async (prefix: string): Promise<void> => {
    if (!isConfigured()) return;
    try {
      let cursor = '0';
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
        cursor = next;
        if (keys.length) await client.del(...keys);
      } while (cursor !== '0');
    } catch (err) {
      logger.warn('Cache invalidation failed', { prefix, error: (err as Error).message });
    }
  };

  return { remember, forget, invalidatePrefix };
};

/**
 * `ioredis` as the four commands this module uses, written out rather than cast: if a command's signature drifts, the mismatch is a compile error here instead of a
 * runtime surprise inside a catch that would swallow it.
 */
const redisCacheClient: CacheClient = {
  get: (key) => redis.get(key),
  set: (key, value, mode, ttl) => redis.set(key, value, mode, ttl),
  del: (...keys) => redis.del(...keys),
  scan: async (cursor, mode, pattern, mode2, count) => {
    const [next, keys] = await redis.scan(cursor, mode, pattern, mode2, count);
    return [next, keys];
  },
};

const cache = cacheWith(redisCacheClient);

export const remember = cache.remember;
export const forget = cache.forget;
export const invalidatePrefix = cache.invalidatePrefix;

// ---- 026 (R17, FR-014): organisation-first key builders ----------------------------------------------------
//
// Every cached answer's key starts with its organisation, so a bug can never serve one organisation's cached
// answer to another — proven by tests/isolation/cache-tenancy.test.ts. `organization_id` is required everywhere
// (no `'any'` fallback); `tests/architecture/security.test.ts` rule 2 fails the build on any `remember(`/
// `invalidatePrefix(` call in `src/modules` whose first argument is not one of these builders.

/** The one place a cache key is assembled — every builder below goes through it. */
export const cacheKey = (organizationId: string, ...parts: Array<string | number>): string =>
  `org:${organizationId}:${parts.join(':')}`;

/** The two prefixes that hold a branch's calendar/availability reads (appointments + slot lists). */
export const availabilityPrefixes = (organizationId: string, branchId: string): [string, string] => [
  `${cacheKey(organizationId, 'appt', branchId)}:`,
  `${cacheKey(organizationId, 'slots', branchId)}:`,
];

export const appointmentsTodayKey = (organizationId: string, branchId: string, date: string): string =>
  cacheKey(organizationId, 'appt', branchId, 'today', date);

export const slotsKey = (organizationId: string, branchId: string, providerId: string, date: string, duration: number): string =>
  cacheKey(organizationId, 'slots', branchId, providerId, date, duration);

/** Clears every cached availability read of a branch (calendar, today, slots). Never throws. */
export const invalidateAvailability = async (organizationId: string, branchId: string): Promise<void> => {
  await Promise.all(availabilityPrefixes(organizationId, branchId).map((prefix) => invalidatePrefix(prefix)));
};

export const patientProfileKey = (organizationId: string, patientId: string): string =>
  cacheKey(organizationId, 'patient', patientId, 'profile');

/** Everything cached about one patient (profile and any future sub-key) — used only to invalidate. */
export const patientPrefix = (organizationId: string, patientId: string): string => `${cacheKey(organizationId, 'patient', patientId)}:`;

export const patientSearchPrefix = (organizationId: string, branchId: string): string =>
  `${cacheKey(organizationId, 'patients', branchId, 'search')}:`;

export const patientSearchKey = (organizationId: string, branchId: string, digest: string): string =>
  cacheKey(organizationId, 'patients', branchId, 'search', digest);

/** 025 research R7: the prefix of a branch's dashboard answers (every day and scope). */
export const dashboardPrefix = (organizationId: string, branchId: string): string =>
  `${cacheKey(organizationId, 'rpt', 'dash', branchId)}:`;

/**
 * 025 research R7 (MVP v1.20 §15 rule 14, FR-032): clears every cached dashboard answer of a branch — every day and
 * scope — after a committed write to its appointments, patients, encounters, invoices, credit notes, payments, refunds
 * or insurer payments. Never throws.
 */
export const invalidateDashboard = async (organizationId: string, branchId: string): Promise<void> => {
  await invalidatePrefix(dashboardPrefix(organizationId, branchId));
};

/** A report answer, keyed by whatever parts the report module already builds (report name, scope, filters…). */
export const reportKey = (organizationId: string, ...parts: Array<string | number>): string =>
  cacheKey(organizationId, 'rpt', ...parts);

/** 027: a platform read cached across organisations (the console's overview and list) — the "organisation" slot is `platform`. */
/** 045 (MVP v1.43 §12 rule 36): the clinic's currency code, read for its minor digits on every request. */
export const currencyKey = (organizationId: string): string => cacheKey(organizationId, 'currency');

export const platformKey = (...parts: Array<string | number>): string => cacheKey('platform', ...parts);

/** Every platform read cached by `platformKey` — cleared when a clinic's status, profile or plan changes. */
export const platformPrefix = (): string => cacheKey('platform', '');

export const notificationCountKey = (organizationId: string, userId: string): string =>
  cacheKey(organizationId, 'notif', 'count', userId);

// ---- 031 (MVP v1.26 §26 G14): the public catalogue — platform-level, the same for every visitor ----------------------
//
// The only cache keys without an organisation: the public specialty registry and public plans hold no clinic data and
// are read by anonymous visitors. Built here so the tenancy rule (every module key comes from a builder) still holds.
/** 034 (§25 L13–L15): which organisation a host belongs to — public, platform-level, cleared on address changes. */
export const hostPrefix = (): string => 'public:host:';
export const hostKey = (host: string): string => `${hostPrefix()}${host}`;
export const invalidateHosts = async (): Promise<void> => {
  await invalidatePrefix(hostPrefix());
};

export const publicCatalogPrefix = (): string => 'public:catalog:';
export const publicCatalogKey = (part: 'specialties' | 'plans'): string => `${publicCatalogPrefix()}${part}`;

/**
 * 033 (MVP v1.28 §26 G27): clears the public catalogue after a registry or public-plan write, so the site's live read shows
 * the change within seconds instead of after the ten-minute expiry. Never throws.
 */
export const invalidatePublicCatalog = async (): Promise<void> => {
  await invalidatePrefix(publicCatalogPrefix());
};
