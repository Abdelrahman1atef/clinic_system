import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.RoleUncheckedCreateInput) => prisma.role.create({ data });

export const findMany = (organization_id?: string) =>
  prisma.role.findMany({ where: organization_id ? { organization_id } : undefined, orderBy: { created_at: 'asc' } });

export const findById = (id: string) => prisma.role.findUnique({ where: { id } });

export const update = (id: string, data: Prisma.RoleUncheckedUpdateInput) => prisma.role.update({ where: { id }, data });

export const remove = (id: string) => prisma.role.delete({ where: { id } });
