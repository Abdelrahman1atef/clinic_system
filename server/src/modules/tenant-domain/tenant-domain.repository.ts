import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** 034 (MVP v1.30 §25 L17): the clinic's custom domains, inside the organisation's context. */
export const list = (organization_id: string) =>
  prisma.tenantDomain.findMany({ where: { organization_id }, orderBy: { created_at: 'asc' } });

export const find = (organization_id: string, id: string) => prisma.tenantDomain.findFirst({ where: { id, organization_id } });

export const findByHost = (organization_id: string, host: string) => prisma.tenantDomain.findFirst({ where: { organization_id, host } });

export const create = (data: Prisma.TenantDomainUncheckedCreateInput) => prisma.tenantDomain.create({ data });

export const update = (id: string, data: Prisma.TenantDomainUncheckedUpdateInput) => prisma.tenantDomain.update({ where: { id }, data });
