import redis from '../../config/redis';
import { logger } from '../../config/logger';
import { cacheKey } from '../../shared/cache';
import { FEATURE_KEYS, MODULES, SUB_FEATURES } from '../../config/modules';
import * as entitlementRepository from './entitlement.repository';

/** Why a key is (not) entitled — what the console's *Features* tab shows as source chips. */
export interface EntitlementSource {
  essential: boolean;
  plan: boolean;
  override: 'on' | 'off' | null;
  override_ends_at: string | null;
  specialty: boolean;
  flag: boolean | null;
}

export interface Entitlements {
  /** Entitled module keys (essential ones included). */
  modules: string[];
  /** Record-holding modules that are not entitled: existing records stay readable. */
  readOnlyModules: string[];
  /** Entitled feature keys: the entitled modules plus the entitled sub-features. */
  features: string[];
  sources: Record<string, EntitlementSource>;
}

const VERSION_KEY = 'entitlements:v';
const TTL_SECONDS = 60;

const keyOf = (organizationId: string) => cacheKey(organizationId, 'entitlements');

/** Pure resolution of MVP §25 P32 — exported for the table test. */
export const compute = (
  inputs: Awaited<ReturnType<typeof entitlementRepository.findInputs>>,
  now: Date
): Entitlements => {
  const plan = new Set(inputs.planKeys);
  const overrides = new Map(inputs.overrides.filter((o) => o.ends_at > now).map((o) => [o.key, o]));
  const specialtySlugs = new Set(inputs.specialties.map((s) => s.slug));
  const specialtyKeys = new Set(inputs.specialties.flatMap((s) => s.module_keys));
  const flags = new Map(inputs.flags.map((f) => [f.key, f]));

  const sources: Record<string, EntitlementSource> = {};
  const entitled = new Set<string>();

  const resolve = (key: string, essential: boolean, specialty: string) => {
    const override = overrides.get(key);
    const flag = flags.get(key);
    const flagOn = flag ? flag.default_enabled && (!flag.starts_at || flag.starts_at <= now) : null;
    const specialtyOk = specialty === 'core' || specialtySlugs.has(specialty) || specialtyKeys.has(key);
    sources[key] = {
      essential,
      plan: plan.has(key),
      override: override ? (override.enabled ? 'on' : 'off') : null,
      override_ends_at: override ? override.ends_at.toISOString() : null,
      specialty: specialtyOk,
      flag: flagOn,
    };
    if (essential) return true;
    // A live override beats the global flag (FR-024): a feature can be piloted for one clinic or stopped for one.
    if (override) return override.enabled && specialtyOk;
    return plan.has(key) && specialtyOk && flagOn !== false;
  };

  for (const m of MODULES) {
    if (resolve(m.key, m.kind === 'essential', m.specialty)) entitled.add(m.key);
  }

  const features = new Set(entitled);
  for (const key of SUB_FEATURES) {
    // A sub-feature needs its parent module (the key without its last segment) as well.
    const parent = key.slice(0, key.lastIndexOf('.'));
    if (resolve(key, false, 'core') && entitled.has(parent)) features.add(key);
  }

  return {
    modules: MODULES.filter((m) => entitled.has(m.key)).map((m) => m.key),
    readOnlyModules: MODULES.filter((m) => m.kind === 'records' && !entitled.has(m.key)).map((m) => m.key),
    features: FEATURE_KEYS.filter((k) => features.has(k)),
    sources,
  };
};

/**
 * The organisation's entitlements, cached 60 s with one Redis round trip (value, global version, database stamp). The
 * TTL still bounds the time-based inputs - an override whose `ends_at` passes - while the stamp bounds every write.
 */
export const resolve = async (organizationId: string): Promise<Entitlements> => {
  const key = keyOf(organizationId);
  let version = '0';
  // The stamp is what makes the cache follow a change the API never heard about. The version stamp only moves when this
  // process (or a peer) calls bust/bustAll, so a plan written with SQL used to stay live for the whole TTL - which is
  // how a downgraded clinic kept writing on its old plan (e2e/entitlements.spec.ts, and master's own e2e run on
  // 2026-12-15). The database stamp moves on the write itself.
  let stamp = '';
  try {
    stamp = await entitlementRepository.findStamp(organizationId);
  } catch (err) {
    // No stamp means no cache hit below (an empty stamp never equals a stored one), so a failing read costs a recompute
    // rather than a stale answer.
    logger.warn('Entitlement stamp read failed', { error: (err as Error).message });
  }
  try {
    const [v, hit] = await redis.mget(VERSION_KEY, key);
    version = v ?? '0';
    if (hit) {
      const cached = JSON.parse(hit) as { v: string; stamp?: string; value: Entitlements };
      if (cached.v === version && cached.stamp === stamp) return cached.value;
    }
  } catch (err) {
    logger.warn('Entitlement cache read failed', { error: (err as Error).message });
  }
  const value = compute(await entitlementRepository.findInputs(organizationId, new Date()), new Date());
  try {
    await redis.set(key, JSON.stringify({ v: version, stamp, value }), 'EX', TTL_SECONDS);
  } catch (err) {
    logger.warn('Entitlement cache write failed', { error: (err as Error).message });
  }
  return value;
};

/** Clears one organisation's cached resolution (plan, override, specialty or status change). */
export const bust = async (organizationId: string): Promise<void> => {
  try {
    await redis.del(keyOf(organizationId));
  } catch (err) {
    logger.warn('Entitlement cache bust failed', { error: (err as Error).message });
  }
};

/** Clears every organisation's resolution (a global flag changed) by bumping the version key. */
export const bustAll = async (): Promise<void> => {
  try {
    await redis.incr(VERSION_KEY);
  } catch (err) {
    logger.warn('Entitlement version bump failed', { error: (err as Error).message });
  }
};

export const hasModule = async (organizationId: string, key: string): Promise<boolean> =>
  (await resolve(organizationId)).modules.includes(key);

export const hasFeature = async (organizationId: string, key: string): Promise<boolean> =>
  (await resolve(organizationId)).features.includes(key);
