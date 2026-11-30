import type { Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as repo from './service-category.repository';
import type { DentalCategorySeed } from '../service/dental-catalogue.seed';

/** 022 (MVP v1.17 §12 `ServiceCategory`): groups of the price list, a name unique in the organisation. */
const CATEGORY_FIELDS = ['name', 'name_ar', 'sort_order'] as const;

const nameTaken = () => new AppError(409, 'service.category_name_taken', [{ field: 'name', key: 'service.category_name_taken' }]);
const isUniqueViolation = (error: unknown) => !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002';

const guardUnique = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken();
    throw error;
  }
};

const arabic = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

export const list = (organization_id: string) => repo.findMany(organization_id);

/** Insert the dental catalogue's categories once, filling only absent Arabic labels on an existing category. */
export const seedDentalCategories = async (organization_id: string, categories: readonly DentalCategorySeed[]) => {
  let existing = await repo.findMany(organization_id);
  const byName = new Map(existing.map((category) => [category.name.trim().toLowerCase(), category]));
  const missing: Prisma.ServiceCategoryCreateManyInput[] = [];
  for (const category of categories) {
    const current = byName.get(category.name.toLowerCase());
    if (current) {
      if (!current.name_ar?.trim()) await repo.fillMissingArabicName(current.id, organization_id, category.name_ar);
    } else {
      missing.push({ organization_id, ...category });
    }
  }
  if (missing.length) await repo.createMany(missing);
  existing = await repo.findMany(organization_id);
  return new Map(existing.map((category) => [category.name.trim().toLowerCase(), category.id]));
};

export const create = async (body: Record<string, unknown>, organization_id: string) => {
  const data = pick(body, CATEGORY_FIELDS);
  const name = String(data.name).trim();
  if (await repo.findByName(organization_id, name)) throw nameTaken();
  return guardUnique(() =>
    repo.create({ organization_id, name, name_ar: arabic(data.name_ar), ...(typeof data.sort_order === 'number' ? { sort_order: data.sort_order } : {}) })
  );
};

export const update = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  if (!(await repo.findById(id, organization_id))) throw notFound('service.category_not_found');
  const data = pick(body, CATEGORY_FIELDS);
  const patch: Record<string, unknown> = {};
  if ('name' in data) {
    const name = String(data.name).trim();
    if (await repo.findByName(organization_id, name, id)) throw nameTaken();
    patch.name = name;
  }
  if ('name_ar' in data) patch.name_ar = arabic(data.name_ar);
  if (typeof data.sort_order === 'number') patch.sort_order = data.sort_order;
  return guardUnique(() => repo.update(id, patch));
};
