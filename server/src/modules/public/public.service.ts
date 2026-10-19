import { remember, publicCatalogKey } from '../../shared/cache';
import * as specialtyService from '../specialty/specialty.service';
import * as planService from '../plan/plan.service';
import * as leadDemand from '../lead/lead.demand';

/**
 * 031 (MVP v1.26 §26 G14): what the public site reads — the registry (no declined specialty, honest request counts) and
 * the public plans. Cached ten minutes under the platform-level catalogue keys (`shared/cache.ts`) — a registry or plan
 * change shows within ten minutes (the static site itself changes only when it is rebuilt).
 */
const CATALOGUE_TTL_SECONDS = 10 * 60;

export const specialties = () =>
  remember(publicCatalogKey('specialties'), CATALOGUE_TTL_SECONDS, async () => {
    const [registry, counts] = await Promise.all([specialtyService.publicRegistry(), leadDemand.publicRequestCounts()]);
    return {
      version: new Date().toISOString(),
      regions: registry.regions,
      specialties: registry.specialties.map(({ id, ...s }) => ({ ...s, request_count: counts.get(id) ?? null })),
    };
  });

export const plans = () => remember(publicCatalogKey('plans'), CATALOGUE_TTL_SECONDS, async () => ({ plans: await planService.publicPlans() }));
