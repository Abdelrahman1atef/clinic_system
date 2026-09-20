import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { USER_PUBLIC_SELECT } from './user.constants';

export const create = (data: Prisma.UserUncheckedCreateInput) => prisma.user.create({ data, select: USER_PUBLIC_SELECT });

export const findMany = (organization_id?: string) =>
  prisma.user.findMany({
    where: organization_id ? { organization_id } : undefined,
    select: USER_PUBLIC_SELECT,
    orderBy: { created_at: 'asc' },
  });

export const findById = (id: string) => prisma.user.findUnique({ where: { id }, select: USER_PUBLIC_SELECT });

export const findByEmail = (email: string) => prisma.user.findUnique({ where: { email }, select: { id: true } });

export const update = (id: string, data: Prisma.UserUncheckedUpdateInput) =>
  prisma.user.update({ where: { id }, data, select: USER_PUBLIC_SELECT });

export const softDelete = (id: string) =>
  prisma.user.update({ where: { id }, data: { status: 'inactive' }, select: USER_PUBLIC_SELECT });
