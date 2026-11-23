import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { worksInBranch } from '../../shared/provider-branch';

const PROVIDER_SELECT = {
  id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, email: true, specialty: true, branch_id: true, status: true,
} as const;


export const findProviders = (organization_id: string, branch_id?: string) =>
  prisma.user.findMany({
    where: { organization_id, is_provider: true, status: 'active', ...(branch_id ? { OR: worksInBranch(branch_id) } : {}) },
    select: PROVIDER_SELECT,
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
  });

export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id, is_provider: true }, select: { ...PROVIDER_SELECT, is_provider: true } });

export const findSchedule = (user_id: string, branch_id: string) =>
  prisma.providerSchedule.findMany({ where: { user_id, branch_id }, orderBy: [{ day_of_week: 'asc' }, { start_time: 'asc' }] });

export const findScheduleForDay = (user_id: string, branch_id: string, day_of_week: number) =>
  prisma.providerSchedule.findMany({ where: { user_id, branch_id, day_of_week, is_available: true }, orderBy: { start_time: 'asc' } });

export const hasAnySchedule = async (user_id: string, branch_id: string) =>
  (await prisma.providerSchedule.count({ where: { user_id, branch_id } })) > 0;

/** Replaces the whole weekly schedule of a provider in a branch atomically. */
export const replaceSchedule = (user_id: string, branch_id: string, entries: Prisma.ProviderScheduleUncheckedCreateInput[]) =>
  prisma.$transaction(async (tx) => {
    await tx.providerSchedule.deleteMany({ where: { user_id, branch_id } });
    if (entries.length) await tx.providerSchedule.createMany({ data: entries });
    return tx.providerSchedule.findMany({ where: { user_id, branch_id }, orderBy: [{ day_of_week: 'asc' }, { start_time: 'asc' }] });
  });

/** Whether the provider works in `branch_id` (same rule as the list above). */
export const providerWorksIn = async (user_id: string, organization_id: string, branch_id: string) =>
  (await prisma.user.count({ where: { id: user_id, organization_id, OR: worksInBranch(branch_id) } })) > 0;
