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
 * 028: a stamp that changes whenever anything the resolution reads changes - the plan's keys, the tenant's overrides, the
 * specialty set together with those specialties' own keys, and the feature flags.
 *
 * `xmin` is the per-row transaction id Postgres keeps on every tuple: it changes on any update and needs no `updated_at`
 * column, and it is visible to every writer including psql. The counts catch a delete that leaves the largest id alone.
 * This is the fact the cache compares against, so a plan changed behind the API's back - SQL, a script, a support
 * action - is read stale only until the next request rather than for the life of the TTL.
 */
export const findStamp = async (organization_id: string): Promise<string> => {
  const rows = await prisma.$queryRaw<{ stamp: string | null }[]>`
    SELECT concat_ws('|',
      (SELECT p.module_keys::text || ':' || p.xmin::text
         FROM organizations o JOIN plans p ON p.id = o.plan_id WHERE o.id = ${organization_id}::uuid),
      (SELECT count(*)::text || ':' || coalesce(max(xmin::text), '')
         FROM tenant_feature_overrides WHERE organization_id = ${organization_id}::uuid),
      (SELECT count(*)::text || ':' || coalesce(max(os.xmin::text), '') || ':' || coalesce(max(s.xmin::text), '')
         FROM organization_specialties os JOIN specialties s ON s.id = os.specialty_id
        WHERE os.organization_id = ${organization_id}::uuid),
      (SELECT count(*)::text || ':' || coalesce(max(xmin::text), '') FROM feature_flags)
    ) AS stamp`;
  return rows[0]?.stamp ?? '';
};
