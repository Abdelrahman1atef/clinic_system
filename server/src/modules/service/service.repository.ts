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
