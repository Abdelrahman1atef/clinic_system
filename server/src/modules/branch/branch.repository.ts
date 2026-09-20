import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.BranchUncheckedCreateInput) => prisma.branch.create({ data });

export const findMany = (organization_id?: string) =>
  prisma.branch.findMany({ where: organization_id ? { organization_id } : undefined, orderBy: { created_at: 'asc' } });

export const findById = (id: string) => prisma.branch.findUnique({ where: { id } });

export const findByOrgAndCode = (organization_id: string, code: string) =>
  prisma.branch.findFirst({ where: { organization_id, code } });

export const update = (id: string, data: Prisma.BranchUncheckedUpdateInput) => prisma.branch.update({ where: { id }, data });

export const softDelete = (id: string) => prisma.branch.update({ where: { id }, data: { status: 'inactive' } });
