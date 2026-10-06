import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export interface ListFilters {
  branch_id: string;
  status?: string;
  q?: string;
}

const whereOf = (f: ListFilters): Prisma.ServiceWhereInput => ({
  branch_id: f.branch_id,
  status: f.status ?? 'active',
  ...(f.q ? { name: { contains: f.q, mode: 'insensitive' } } : {}),
});

export const findMany = (filters: ListFilters) => prisma.service.findMany({ where: whereOf(filters), orderBy: { name: 'asc' } });

/** Names of every service of a branch, whatever its status — the seed never adds a second one of a name. */
export const findNamesOfBranch = async (branch_id: string) =>
  new Set((await prisma.service.findMany({ where: { branch_id }, select: { name: true } })).map((s) => s.name));

export const createMany = (data: Prisma.ServiceCreateManyInput[]) => prisma.service.createMany({ data });
