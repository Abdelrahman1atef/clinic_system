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

/** Open and closed rows of the given days, in day/start order. */
export const findForDays = (branch_id: string, days: number[]) =>
  prisma.workingHours.findMany({ where: { branch_id, day_of_week: { in: days } }, orderBy: [{ day_of_week: 'asc' }, { start_time: 'asc' }] });

/** 015 R1: one transaction — drop the rows of the target days, create the copies. */
export const replaceDays = (branch_id: string, days: number[], rows: Prisma.WorkingHoursCreateManyInput[]) =>
  prisma.$transaction(async (tx) => {
    await tx.workingHours.deleteMany({ where: { branch_id, day_of_week: { in: days } } });
    const created = await tx.workingHours.createManyAndReturn({ data: rows });
    return created;
  });

/** 015 R1: the primary row and every matching row change together or not at all. */
export const updateMany = (updates: { id: string; data: Prisma.WorkingHoursUncheckedUpdateInput }[]) =>
  prisma.$transaction(async (tx) => {
    const rows = [];
    for (const u of updates) rows.push(await tx.workingHours.update({ where: { id: u.id }, data: u.data }));
    return rows;
  });

