import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { COMPANY_SELECT } from './insurance-company.constants';

/** The organisation's companies by name; deactivated ones only on request. */
export const findMany = (organization_id: string, includeInactive: boolean) =>
  prisma.insuranceCompany.findMany({
    where: { organization_id, ...(includeInactive ? {} : { is_active: true }) },
    select: COMPANY_SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });

/** Scoped to the organisation, so another organisation's id looks like a 404. */
export const findById = (id: string, organization_id: string) => prisma.insuranceCompany.findFirst({ where: { id, organization_id }, select: COMPANY_SELECT });

/** A company of the organisation with this name, whatever its case (FR-120: unique per organisation). */
export const findByName = (organization_id: string, name: string, excludeId?: string) =>
  prisma.insuranceCompany.findFirst({
    where: { organization_id, name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });

export const create = (data: Prisma.InsuranceCompanyUncheckedCreateInput) => prisma.insuranceCompany.create({ data, select: COMPANY_SELECT });

export const update = (id: string, data: Prisma.InsuranceCompanyUncheckedUpdateInput) => prisma.insuranceCompany.update({ where: { id }, data, select: COMPANY_SELECT });
