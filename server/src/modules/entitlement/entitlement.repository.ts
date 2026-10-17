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
