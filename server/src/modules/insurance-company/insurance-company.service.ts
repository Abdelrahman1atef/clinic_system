import type { Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as repo from './insurance-company.repository';
import { COMPANY_FIELDS } from './insurance-company.constants';

/**
 * MVP v1.16 §7 rule 13 and the `InsuranceCompany` entity (021 research R34, FR-120): the organisation's insurance
 * companies in English and Arabic, named on patient coverages. The English name is unique within the organisation
 * (whatever its case); a company is deactivated, never deleted, and a deactivated one is not offered for new
 * coverages while the coverages that name it keep it.
 */

export type InsuranceCompany = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

/** 409 on the name field, so the form shows it there. */
const nameTaken = () => new AppError(409, 'insurance_company.name_taken', [{ field: 'name', key: 'insurance_company.name_taken' }]);

/** The database's own unique index (organisation, name) answers a race the lookup above could not see. */
const isUniqueViolation = (error: unknown) => !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002';

const guardUnique = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken();
    throw error;
  }
};

const assertNameFree = async (organization_id: string, name: string, excludeId?: string) => {
  if (await repo.findByName(organization_id, name, excludeId)) throw nameTaken();
};

/** An empty Arabic name is no Arabic name. */
const arabicName = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** `GET /insurance-companies` — active ones by name; `include_inactive` adds the deactivated (the admin page). */
export const list = (organization_id: string, includeInactive = false) => repo.findMany(organization_id, includeInactive);

/** A company of the caller's organisation (404 otherwise — another organisation's ids look absent). */
export const getCompany = async (id: string, organization_id: string): Promise<InsuranceCompany> => {
  const company = await repo.findById(id, organization_id);
  if (!company) throw notFound('insurance_company.not_found');
  return company;
};

/** For the coverage rules (research R34): the company, or `null` when it is not one of the organisation's. */
export const findForOrganization = (id: string, organization_id: string) => repo.findById(id, organization_id);

export const createCompany = async (body: Record<string, unknown>, organization_id: string) => {
  const data = pick(body, COMPANY_FIELDS);
  const name = String(data.name).trim();
  await assertNameFree(organization_id, name);
  return guardUnique(() =>
    repo.create({ organization_id, name, name_ar: arabicName(data.name_ar), ...(typeof data.is_active === 'boolean' ? { is_active: data.is_active } : {}) })
  );
};

/** Names and `is_active` (deactivate / reactivate); a field left out keeps its value. */
export const updateCompany = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  await getCompany(id, organization_id);
  const data = pick(body, COMPANY_FIELDS);
  const patch: Prisma.InsuranceCompanyUncheckedUpdateInput = {};
  if ('name' in data) {
    const name = String(data.name).trim();
    await assertNameFree(organization_id, name, id);
    patch.name = name;
  }
  if ('name_ar' in data) patch.name_ar = arabicName(data.name_ar);
  if (typeof data.is_active === 'boolean') patch.is_active = data.is_active;
  return guardUnique(() => repo.update(id, patch));
};
