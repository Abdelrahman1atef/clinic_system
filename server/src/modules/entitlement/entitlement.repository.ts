// 028: cross-organisation by design — plan, override, specialty and flag rows of one organisation (no patient data).
import prisma from '../../config/db-bypass';

export const findInputs = async (organization_id: string, now: Date) => {
  const [organization, overrides, specialties, flags] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organization_id }, select: { plan: { select: { module_keys: true } } } }),
    prisma.tenantFeatureOverride.findMany({
      where: { organization_id, ends_at: { gt: now } },
      select: { key: true, enabled: true, ends_at: true },
    }),
    prisma.organizationSpecialty.findMany({
      where: { organization_id },
      select: { specialty: { select: { slug: true, module_keys: true } } },
    }),
    prisma.featureFlag.findMany({ select: { key: true, default_enabled: true, starts_at: true } }),
  ]);
  return {
    planKeys: organization?.plan.module_keys ?? [],
    overrides,
    specialties: specialties.map((s) => s.specialty),
    flags,
  };
};

/**
 * 028: the stamp is the inputs themselves, folded into one string - the plan's keys, the tenant's overrides, the
 * specialty set with those specialties' own keys, and the feature flags. A resolution cached under a different stamp is
 * a miss, so a plan changed behind the API's back (SQL, a script, a support action) is read stale only until the next
 * request rather than for the life of the TTL.
 *
 * The values are in the stamp, not just the row counts: a dump and restore that reassigns transaction ids in insert
 * order can reproduce the same count against different data, and a stamp that only counted would call that a hit. It is
 * one aggregate query instead of the four `findInputs` makes, which is what the cache still buys - the values decide
 * whether it is worth computing, they do not remove the read.
 *
 * `feature_flags` is global and has no index to narrow by, so that part is a small sequential scan on every resolution.
 * The other three are index lookups.
 */
export const findStamp = async (organization_id: string): Promise<string> => {
  const rows = await prisma.$queryRaw<{ stamp: string | null }[]>`
    SELECT concat_ws('|',
      (SELECT p.module_keys::text
         FROM organizations o JOIN plans p ON p.id = o.plan_id WHERE o.id = ${organization_id}::uuid),
      (SELECT coalesce(string_agg(key || '=' || enabled::text || '@' || ends_at::text, ',' ORDER BY key), '')
         FROM tenant_feature_overrides WHERE organization_id = ${organization_id}::uuid),
      (SELECT coalesce(string_agg(s.slug || '=' || s.module_keys::text, ',' ORDER BY s.slug), '')
         FROM organization_specialties os JOIN specialties s ON s.id = os.specialty_id
        WHERE os.organization_id = ${organization_id}::uuid),
      (SELECT coalesce(string_agg(key || '=' || default_enabled::text || '@' || coalesce(starts_at::text, '-'), ',' ORDER BY key), '')
         FROM feature_flags)
    ) AS stamp`;
  return rows[0]?.stamp ?? '';
};
