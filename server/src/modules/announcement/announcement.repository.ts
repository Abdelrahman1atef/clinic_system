// 028 US14: announcements are global (an operator writes one for many clinics) and their dismissals carry the clinic and user
// they belong to - both read and written with the audited bypass client, always filtered by the explicit user / organisation.
import type { Prisma } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

export const create = (data: Prisma.AnnouncementUncheckedCreateInput) => bypassPrisma.announcement.create({ data });

export const findById = (id: string) => bypassPrisma.announcement.findUnique({ where: { id } });

export const update = (id: string, data: Prisma.AnnouncementUncheckedUpdateInput) => bypassPrisma.announcement.update({ where: { id }, data });

/** Newest window first; `activeAt` keeps the ones whose window holds that moment and that were not ended early. */
export const list = (activeAt: Date | null) =>
  bypassPrisma.announcement.findMany({
    where: activeAt ? { starts_at: { lte: activeAt }, ends_at: { gt: activeAt }, ended_at: null } : {},
    orderBy: [{ starts_at: 'desc' }, { id: 'asc' }],
    take: 500,
  });

export const activeAt = (now: Date) => list(now);

export const adminNames = async (ids: string[]): Promise<Map<string, string>> => {
  if (ids.length === 0) return new Map();
  const rows = await bypassPrisma.platformAdmin.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
};

/** What the audience rules match a clinic on: its plan and its specialties. */
export const organizationFacts = async (organizationId: string) => {
  const [organization, specialties] = await Promise.all([
    bypassPrisma.organization.findUnique({ where: { id: organizationId }, select: { plan_id: true } }),
    bypassPrisma.organizationSpecialty.findMany({ where: { organization_id: organizationId }, select: { specialty_id: true } }),
  ]);
  return { plan_id: organization?.plan_id ?? null, specialty_ids: specialties.map((s) => s.specialty_id) };
};

export const dismissedIds = async (userId: string, organizationId: string): Promise<Set<string>> => {
  const rows = await bypassPrisma.announcementDismissal.findMany({ where: { user_id: userId, organization_id: organizationId }, select: { announcement_id: true } });
  return new Set(rows.map((r) => r.announcement_id));
};

export const dismiss = async (announcementId: string, userId: string, organizationId: string): Promise<void> => {
  await bypassPrisma.announcementDismissal.createMany({ data: [{ announcement_id: announcementId, user_id: userId, organization_id: organizationId }], skipDuplicates: true });
};

export const countPlans = (ids: string[]) => bypassPrisma.plan.count({ where: { id: { in: ids } } });
export const countSpecialties = (ids: string[]) => bypassPrisma.specialty.count({ where: { id: { in: ids } } });
export const countOrganizations = (ids: string[]) => bypassPrisma.organization.count({ where: { id: { in: ids } } });
