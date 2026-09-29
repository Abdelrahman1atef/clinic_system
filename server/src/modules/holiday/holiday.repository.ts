import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.HolidayUncheckedCreateInput) => prisma.holiday.create({ data });

export const findManyByBranch = (branch_id: string, from?: Date) =>
  prisma.holiday.findMany({ where: { branch_id, ...(from ? { date: { gte: from } } : {}) }, orderBy: { date: 'asc' } });

export const findByBranchAndDate = (branch_id: string, date: Date) => prisma.holiday.findUnique({ where: { branch_id_date: { branch_id, date } } });

export const findById = (id: string, organization_id: string) => prisma.holiday.findFirst({ where: { id, branch: { organization_id } } });

export const remove = (id: string) => prisma.holiday.delete({ where: { id } });

/** Holidays of the branch whose date lies in [from, to]. */
export const findInRange = (branch_id: string, from: Date, to: Date) =>
  prisma.holiday.findMany({ where: { branch_id, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } });

export const findDates = (branch_id: string, dates: Date[]) =>
  prisma.holiday.findMany({ where: { branch_id, date: { in: dates } }, select: { date: true } });

/** 015 R2: what another branch can hand over — upcoming dates and every recurring holiday. */
export const findCopyable = (branch_id: string, today: Date) =>
  prisma.holiday.findMany({ where: { branch_id, OR: [{ date: { gte: today } }, { is_recurring: true }] }, orderBy: { date: 'asc' } });

export const createManyTx = (rows: Prisma.HolidayCreateManyInput[]) => prisma.holiday.createManyAndReturn({ data: rows });

export const findOrganizationTimezone = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } });

