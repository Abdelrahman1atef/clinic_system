import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.WorkingHoursUncheckedCreateInput) => prisma.workingHours.create({ data });

export const findManyByBranch = (branch_id: string) =>
  prisma.workingHours.findMany({ where: { branch_id }, orderBy: [{ day_of_week: 'asc' }, { start_time: 'asc' }] });

export const findForDay = (branch_id: string, day_of_week: number, excludeId?: string) =>
  prisma.workingHours.findMany({ where: { branch_id, day_of_week, ...(excludeId ? { id: { not: excludeId } } : {}) } });

export const findById = (id: string, organization_id: string) =>
  prisma.workingHours.findFirst({ where: { id, branch: { organization_id } } });

export const update = (id: string, data: Prisma.WorkingHoursUncheckedUpdateInput) => prisma.workingHours.update({ where: { id }, data });

export const remove = (id: string) => prisma.workingHours.delete({ where: { id } });
