import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

const SELECT = { id: true, name: true, name_ar: true, sort_order: true, created_at: true, updated_at: true } as const;

export const findMany = (organization_id: string) =>
  prisma.serviceCategory.findMany({ where: { organization_id }, select: SELECT, orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] });

/** Scoped to the organisation, so another organisation's id looks like a 404. */
export const findById = (id: string, organization_id: string) => prisma.serviceCategory.findFirst({ where: { id, organization_id }, select: SELECT });

export const findByName = (organization_id: string, name: string, excludeId?: string) =>
  prisma.serviceCategory.findFirst({
    where: { organization_id, name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });

export const create = (data: Prisma.ServiceCategoryUncheckedCreateInput) => prisma.serviceCategory.create({ data, select: SELECT });

export const update = (id: string, data: Prisma.ServiceCategoryUncheckedUpdateInput) => prisma.serviceCategory.update({ where: { id }, data, select: SELECT });
