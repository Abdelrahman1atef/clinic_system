import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.HolidayUncheckedCreateInput) => prisma.holiday.create({ data });

export const findManyByBranch = (branch_id: string, from?: Date) =>
  prisma.holiday.findMany({ where: { branch_id, ...(from ? { date: { gte: from } } : {}) }, orderBy: { date: 'asc' } });

export const findByBranchAndDate = (branch_id: string, date: Date) => prisma.holiday.findUnique({ where: { branch_id_date: { branch_id, date } } });

export const findById = (id: string, organization_id: string) => prisma.holiday.findFirst({ where: { id, branch: { organization_id } } });

export const remove = (id: string) => prisma.holiday.delete({ where: { id } });
