import { Prisma } from '@prisma/client';
import prisma from '../../config/db';


export const create = (data: Prisma.RoomUncheckedCreateInput) => prisma.room.create({ data });

export const findManyByBranch = (branch_id: string, includeInactive: boolean) =>
  prisma.room.findMany({
    where: { branch_id, ...(includeInactive ? {} : { status: { not: 'inactive' } }) },
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
  });

/** Scoped through the branch so another organisation's room id looks like a 404. */
export const findById = (id: string, organization_id: string) =>
  prisma.room.findFirst({ where: { id, branch: { organization_id } } });

export const findByBranchAndCode = (branch_id: string, code: string, excludeId?: string) =>
  prisma.room.findFirst({ where: { branch_id, code, ...(excludeId ? { id: { not: excludeId } } : {}) } });

export const update = (id: string, data: Prisma.RoomUncheckedUpdateInput) => prisma.room.update({ where: { id }, data });

export const softDelete = (id: string) => prisma.room.update({ where: { id }, data: { status: 'inactive' } });

