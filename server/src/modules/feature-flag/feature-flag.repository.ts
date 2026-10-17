// 028: global flag rows and one organisation's override rows, written by the operator console — cross-organisation by design
// (flags belong to no clinic), so it uses the audited bypass client. No patient data.
import prisma from '../../config/db-bypass';

export const listFlags = () => prisma.featureFlag.findMany({ orderBy: { key: 'asc' } });

/** Live overrides per key (the console's override count). */
export const countLiveOverrides = async (now: Date): Promise<Map<string, number>> => {
  const rows = await prisma.tenantFeatureOverride.groupBy({ by: ['key'], where: { ends_at: { gt: now } }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.key, r._count._all]));
};

export const findFlag = (key: string) => prisma.featureFlag.findUnique({ where: { key } });

export const upsertFlag = (key: string, data: { default_enabled: boolean; starts_at: Date | null; updated_by: string }) =>
  prisma.featureFlag.upsert({
    where: { key },
    create: { key, ...data },
    update: { ...data, updated_at: new Date() },
  });

export const organizationExists = async (id: string): Promise<boolean> =>
  (await prisma.organization.count({ where: { id } })) > 0;

export const findOverride = (organization_id: string, key: string) =>
  prisma.tenantFeatureOverride.findUnique({ where: { organization_id_key: { organization_id, key } } });

export const upsertOverride = (organization_id: string, key: string, data: { enabled: boolean; reason: string; ends_at: Date; set_by: string }) =>
  prisma.tenantFeatureOverride.upsert({
    where: { organization_id_key: { organization_id, key } },
    create: { organization_id, key, ...data },
    update: { ...data, updated_at: new Date() },
  });

export const deleteOverride = async (organization_id: string, key: string): Promise<boolean> =>
  (await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id, key } })).count > 0;
