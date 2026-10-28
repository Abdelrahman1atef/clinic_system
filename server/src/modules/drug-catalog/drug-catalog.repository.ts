import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import type { CatalogStatus } from './drug-catalog.constants';

/**
 * 053 (MVP v1.51 §28 RX13): the only file touching Prisma for the drug list (constitution VI). Every look-up names the
 * organisation (027 isolation by construction); row-level security is the second wall.
 */

/** Everything a response carries — no `search_text`, no organisation. */
export const DRUG_SELECT = {
  id: true, seed_key: true, generic_name: true, generic_name_ar: true, brand_names: true, form: true, route: true, strength: true, strength_mg: true,
  strength_per_ml: true, atc_code: true, default_dose: true, dose_unit: true, default_frequency: true, default_duration_days: true,
  default_instructions_en: true, default_instructions_ar: true, max_daily_mg_adult: true, min_age_years: true, paed_mg_per_kg_dose_min: true,
  paed_mg_per_kg_dose_max: true, paed_max_mg_per_kg_day: true, paed_max_single_mg: true, safety_classes: true, pregnancy: true, controlled: true,
  is_system: true, is_active: true, created_at: true, updated_at: true,
} satisfies Prisma.DrugCatalogItemSelect;
export type DrugRow = Prisma.DrugCatalogItemGetPayload<{ select: typeof DRUG_SELECT }>;

const termsWhere = (terms: readonly string[]): Prisma.DrugCatalogItemWhereInput =>
  terms.length ? { AND: terms.map((t) => ({ search_text: { contains: t } })) } : {};

/** RX12–RX13: what a prescriber may pick — active, never controlled — matching every folded term. */
export const search = (organization_id: string, terms: readonly string[], take: number) =>
  prisma.drugCatalogItem.findMany({
    where: { organization_id, is_active: true, controlled: false, ...termsWhere(terms) },
    select: DRUG_SELECT,
    orderBy: [{ generic_name: 'asc' }, { strength: 'asc' }],
    take,
  });

/** RX13: how often each entry was put on a prescription line since `since` (drafts discarded are left out), most first. */
export const usageSince = async (organization_id: string, since: Date, take: number) => {
  const rows = await prisma.prescriptionItem.groupBy({
    by: ['drug_catalog_item_id'],
    where: { organization_id, drug_catalog_item_id: { not: null }, created_at: { gt: since }, prescription: { deleted_at: null } },
    _count: { drug_catalog_item_id: true },
    orderBy: { _count: { drug_catalog_item_id: 'desc' } },
    take,
  });
  return rows.map((r) => ({ id: r.drug_catalog_item_id as string, uses: r._count.drug_catalog_item_id }));
};

/** The offerable entries among these ids (active, not controlled). */
export const findOfferable = (organization_id: string, ids: readonly string[]) =>
  prisma.drugCatalogItem.findMany({ where: { organization_id, id: { in: [...ids] }, is_active: true, controlled: false }, select: DRUG_SELECT });

export interface ListFilter {
  organization_id: string;
  terms: readonly string[];
  status: CatalogStatus;
  skip: number;
  take: number;
}

/** The administration list: every entry (controlled ones too), by status and folded terms. */
export const list = async (filter: ListFilter) => {
  const where: Prisma.DrugCatalogItemWhereInput = {
    organization_id: filter.organization_id,
    ...(filter.status === 'all' ? {} : { is_active: filter.status === 'active' }),
    ...termsWhere(filter.terms),
  };
  const [items, total] = await Promise.all([
    prisma.drugCatalogItem.findMany({ where, select: DRUG_SELECT, orderBy: [{ generic_name: 'asc' }, { strength: 'asc' }], skip: filter.skip, take: filter.take }),
    prisma.drugCatalogItem.count({ where }),
  ]);
  return { items, total };
};

/** Scoped by organisation, so another clinic's id looks like a 404. */
export const findById = (id: string, organization_id: string) => prisma.drugCatalogItem.findFirst({ where: { id, organization_id }, select: DRUG_SELECT });

/** The entries of these ids (any state) — the prescription service snapshots and checks them. */
export const findMany = (organization_id: string, ids: readonly string[]) =>
  ids.length === 0 ? Promise.resolve([] as DrugRow[]) : prisma.drugCatalogItem.findMany({ where: { organization_id, id: { in: [...ids] } }, select: DRUG_SELECT });

/** 053 phase 1b (RX18): the entries of these seed keys (any state) — a seeded set names its drugs by seed key. */
export const findManyBySeedKeys = (organization_id: string, keys: readonly string[]) =>
  keys.length === 0 ? Promise.resolve([] as DrugRow[]) : prisma.drugCatalogItem.findMany({ where: { organization_id, seed_key: { in: [...keys] } }, select: DRUG_SELECT });

/** RX11: the generic names of the controlled entries (a typed name equal to one, folded, is refused). */
export const controlledNames = async (organization_id: string): Promise<string[]> =>
  (await prisma.drugCatalogItem.findMany({ where: { organization_id, controlled: true }, select: { generic_name: true } })).map((r) => r.generic_name);

export const create = (data: Prisma.DrugCatalogItemUncheckedCreateInput) => prisma.drugCatalogItem.create({ data, select: DRUG_SELECT });

export const update = (id: string, data: Prisma.DrugCatalogItemUncheckedUpdateInput) => prisma.drugCatalogItem.update({ where: { id }, data, select: DRUG_SELECT });

export const existingSeedKeys = async (organization_id: string): Promise<Set<string>> => {
  const rows = await prisma.drugCatalogItem.findMany({ where: { organization_id, seed_key: { not: null } }, select: { seed_key: true } });
  return new Set(rows.map((r) => r.seed_key as string));
};

/** Insert-only; a concurrent seed of the same organisation is absorbed by the unique `(organization_id, seed_key)`. */
export const createMany = (data: Prisma.DrugCatalogItemCreateManyInput[]) => prisma.drugCatalogItem.createMany({ data, skipDuplicates: true });
