import { Prisma, ServiceStatus } from '@prisma/client';
import prisma from '../../config/db';
import { SERVICE_INCLUDE } from './service.constants';

export interface ListFilters {
  branch_id: string;
  status?: ServiceStatus;
  include_inactive?: boolean;
  category_id?: string;
  q?: string;
}

const whereOf = (f: ListFilters): Prisma.ServiceWhereInput => ({
  branch_id: f.branch_id,
  ...(f.status ? { status: f.status } : f.include_inactive ? {} : { status: 'active' }),
  ...(f.category_id ? { category_id: f.category_id } : {}),
  ...(f.q
    ? {
        OR: [
          { name: { contains: f.q, mode: 'insensitive' } },
          { name_ar: { contains: f.q, mode: 'insensitive' } },
          { code: { contains: f.q, mode: 'insensitive' } },
        ],
      }
    : {}),
});

export const findMany = (filters: ListFilters) =>
  prisma.service.findMany({ where: whereOf(filters), include: SERVICE_INCLUDE, orderBy: [{ status: 'asc' }, { name: 'asc' }] });

/** Scoped to the organisation, so another organisation's service id looks like a 404. */
export const findById = (id: string, organization_id: string) => prisma.service.findFirst({ where: { id, organization_id }, include: SERVICE_INCLUDE });

/** A service of the organisation with this code, whatever its case (the partial unique index is exact-case). */
export const findByCode = (organization_id: string, code: string, excludeId?: string) =>
  prisma.service.findFirst({ where: { organization_id, code: { equals: code, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { id: true } });

export const create = (data: Prisma.ServiceUncheckedCreateInput) => prisma.service.create({ data, include: SERVICE_INCLUDE });

export const update = (id: string, data: Prisma.ServiceUncheckedUpdateInput) => prisma.service.update({ where: { id }, data, include: SERVICE_INCLUDE });

/** Service names and Arabic labels of every branch row, whatever its status. */
export const findSeedCandidatesOfBranch = (branch_id: string) =>
  prisma.service.findMany({ where: { branch_id }, select: { id: true, name: true, name_ar: true, code: true, category_id: true, description: true, exclusive_group: true } });

/** Fill a missing seeded Arabic label without replacing a clinic's own label. */
export const fillMissingArabicName = (id: string, branch_id: string, name_ar: string) =>
  prisma.service.updateMany({
    where: { id, branch_id, OR: [{ name_ar: null }, { name_ar: '' }] },
    data: { name_ar },
  });

export const fillMissingCategory = (id: string, branch_id: string, category_id: string) =>
  prisma.service.updateMany({ where: { id, branch_id, category_id: null }, data: { category_id } });

export const fillMissingCode = (id: string, branch_id: string, code: string) =>
  prisma.service.updateMany({ where: { id, branch_id, code: null }, data: { code } });

export const fillMissingDescription = (id: string, branch_id: string, description: string) =>
  prisma.service.updateMany({ where: { id, branch_id, OR: [{ description: null }, { description: '' }] }, data: { description } });

/** The catalogue's exclusive group reaches a row that has none (a clinic's own group is never replaced). */
export const fillMissingExclusiveGroup = (id: string, branch_id: string, exclusive_group: string) =>
  prisma.service.updateMany({ where: { id, branch_id, exclusive_group: null }, data: { exclusive_group } });

export const findCodesOfOrganization = async (organization_id: string) =>
  new Set((await prisma.service.findMany({ where: { organization_id, code: { not: null } }, select: { code: true } })).map((row) => row.code!));

/** The organisation-wide catalogue code source, used to display/search the code on branch price-list copies. */
export const findCodedNamesOfOrganization = (organization_id: string) =>
  prisma.service.findMany({
    where: { organization_id, code: { not: null } },
    select: { id: true, name: true, code: true, created_at: true },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

export const findOrganizationCurrency = async (organization_id: string) =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { currency: true } }))?.currency ?? null;

export const findOrganizationType = async (organization_id: string) =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { type: true } }))?.type ?? null;

export const createMany = (data: Prisma.ServiceCreateManyInput[]) => prisma.service.createMany({ data });

/** 038: the organisation's branches (a specialty's starter services go to each one). */
export const findBranchIdsOf = async (organization_id: string): Promise<string[]> =>
  (await prisma.branch.findMany({ where: { organization_id }, orderBy: { created_at: 'asc' }, select: { id: true } })).map((b) => b.id);

export const categoryInOrganization = (id: string, organization_id: string) => prisma.serviceCategory.findFirst({ where: { id, organization_id }, select: { id: true } });

/** MVP §12 rule 48: lock the target before reading its names so overlapping copies cannot both add the same service. */
export const copyPriceListWithin = async (
  tx: Prisma.TransactionClient, from_branch_id: string, to_branch_id: string, organization_id: string
): Promise<number> => {
  const key = `service-price-list:${organization_id}:${to_branch_id}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

  const existing = await tx.service.findMany({ where: { organization_id, branch_id: to_branch_id }, select: { name: true } });
  const source = await tx.service.findMany({
    where: { organization_id, branch_id: from_branch_id, name: { notIn: existing.map((s) => s.name) } },
    select: {
      name: true, name_ar: true, description: true, specialty: true, duration: true, default_price: true,
      status: true, line_kind: true, vat_exempt: true, dental_kind: true, category_id: true, exclusive_group: true,
    },
    distinct: ['name'],
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });
  if (source.length === 0) return 0;
  return (await tx.service.createMany({ data: source.map((s) => ({ ...s, branch_id: to_branch_id, organization_id })) })).count;
};

export const copyPriceList = (from_branch_id: string, to_branch_id: string, organization_id: string) =>
  prisma.$transaction((tx) => copyPriceListWithin(tx, from_branch_id, to_branch_id, organization_id), {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  });

/** The oldest other branch of the organisation that has a price list — where a new branch's copy comes from. */
export const findPriceListSource = (organization_id: string, excludeBranchId: string, tx: Prisma.TransactionClient) =>
  tx.branch.findFirst({ where: { organization_id, id: { not: excludeBranchId }, services: { some: {} } }, orderBy: { created_at: 'asc' }, select: { id: true } });

/** 527: releases the connection pool. The client belongs to this layer, so releasing it does too - the one-shot seeding
 * command (`cli/seed-services.ts`) has no business importing it just to end the process. */
export const disconnect = (): Promise<void> => prisma.$disconnect();
