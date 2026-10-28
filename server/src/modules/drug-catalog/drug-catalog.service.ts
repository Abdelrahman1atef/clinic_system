import type { Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { foldSearchText } from '../../shared/arabic';
import { pick } from '../../shared/validation';
import { runAsOrganization } from '../../shared/request-context';
import * as repo from './drug-catalog.repository';
import type { DrugSeed } from './drug-catalog.seed';
import {
  DRUG_FIELDS, IDENTITY_FIELDS, MAX_PAGE_SIZE, MOST_USED_DAYS, MOST_USED_LIMIT, PAGE_SIZE, SEARCH_LIMIT, SEED_CHUNK, type CatalogStatus,
} from './drug-catalog.constants';

/**
 * 053 (MVP v1.51 §28 RX12–RX13): the clinic's drug list. Prescribers search it (active, never controlled) and get the most used
 * entries on focus; Drug Catalog Write keeps it — add, edit defaults and limits, deactivate (never delete); a seeded entry keeps
 * its generic name, form, strength and route. Starter entries are inserted once per clinic by `seedEntries` (insert-only).
 */

export interface Actor {
  id: string;
  organization_id: string;
}

export interface SearchQuery {
  q?: string;
  all?: boolean;
  status?: CatalogStatus;
  page?: number;
  limit?: number;
}

const num = (value: Prisma.Decimal | null): number | null => (value === null ? null : Number(value));

/** The response shape of an entry (decimals as numbers). */
export const toDrug = (row: repo.DrugRow) => ({
  ...row,
  strength_mg: num(row.strength_mg),
  strength_per_ml: num(row.strength_per_ml),
  default_dose: num(row.default_dose),
  max_daily_mg_adult: num(row.max_daily_mg_adult),
  min_age_years: num(row.min_age_years),
  paed_mg_per_kg_dose_min: num(row.paed_mg_per_kg_dose_min),
  paed_mg_per_kg_dose_max: num(row.paed_mg_per_kg_dose_max),
  paed_max_mg_per_kg_day: num(row.paed_max_mg_per_kg_day),
  paed_max_single_mg: num(row.paed_max_single_mg),
});
export type Drug = ReturnType<typeof toDrug>;

/** What a row is searched by: the generic names and the brands, folded (017 research R5). */
export const buildSearchText = (item: { generic_name: string; generic_name_ar?: string | null; brand_names?: readonly string[] | null }) =>
  foldSearchText([item.generic_name, item.generic_name_ar, ...(item.brand_names ?? [])].filter(Boolean).join(' '));

const termsOf = (q: string | undefined) => (q ? foldSearchText(q).split(' ').filter(Boolean) : []);

const cleanBrands = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.map((s) => String(s).trim()).filter(Boolean))] : [];

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/**
 * `GET /drug-catalog`. With `q`: up to 20 offerable matches. Without: the 10 most used entries of the last 180 days, filled up
 * with the first entries of the list so a new clinic still gets ten on focus (RX13). `all=true`: the administration list
 * (Drug Catalog Write — a status other than active needs it).
 */
export const search = async (organization_id: string, query: SearchQuery, canManage: boolean) => {
  const terms = termsOf(query.q);
  if (query.all) {
    const status: CatalogStatus = canManage ? (query.status ?? 'active') : 'active';
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? PAGE_SIZE, MAX_PAGE_SIZE);
    const { items, total } = await repo.list({ organization_id, terms, status, skip: (page - 1) * limit, take: limit });
    return { items: items.map(toDrug), total, page, limit };
  }
  if (terms.length) return { items: (await repo.search(organization_id, terms, SEARCH_LIMIT)).map(toDrug) };

  const since = new Date(Date.now() - MOST_USED_DAYS * 24 * 60 * 60 * 1000);
  const usage = await repo.usageSince(organization_id, since, MOST_USED_LIMIT * 3);
  const rows = await repo.findOfferable(organization_id, usage.map((u) => u.id));
  const rank = new Map(usage.map((u, i) => [u.id, i]));
  const used = rows.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)).slice(0, MOST_USED_LIMIT);
  const fill = used.length < MOST_USED_LIMIT ? (await repo.search(organization_id, [], MOST_USED_LIMIT * 2)).filter((r) => !used.some((u) => u.id === r.id)) : [];
  return { items: [...used, ...fill].slice(0, MOST_USED_LIMIT).map(toDrug), mode: 'most_used' as const };
};

/** An entry of the caller's organisation (404 otherwise — foreign ids look absent). */
export const getItem = async (id: string, organization_id: string) => {
  const row = await repo.findById(id, organization_id);
  if (!row) throw notFound('drug_catalog.not_found');
  return row;
};

/** For the prescription service: the entries of these ids by id (any state — it checks them). */
export const findByIds = async (organization_id: string, ids: readonly string[]) =>
  new Map((await repo.findMany(organization_id, [...new Set(ids)])).map((row) => [row.id, row]));

/** RX11: the folded generic names of the controlled entries. */
export const controlledFoldedNames = async (organization_id: string): Promise<Set<string>> =>
  new Set((await repo.controlledNames(organization_id)).map((name) => foldSearchText(name)));

/** The writable columns of a body, cleaned (`''` → null, brands deduplicated). */
/** 053 phase 1b (RX18): the entries of these seed keys by seed key (any state — the caller checks them). */
export const findBySeedKeys = async (organization_id: string, keys: readonly string[]) =>
  new Map((await repo.findManyBySeedKeys(organization_id, [...new Set(keys)])).map((row) => [row.seed_key as string, row]));

const dataOf = (body: Record<string, unknown>): Record<string, unknown> => {
  const data = pick(body, DRUG_FIELDS) as Record<string, unknown>;
  for (const key of ['generic_name_ar', 'atc_code', 'default_instructions_en', 'default_instructions_ar'] as const) if (key in data) data[key] = text(data[key]);
  if ('generic_name' in data) data.generic_name = String(data.generic_name).trim();
  if ('strength' in data) data.strength = String(data.strength).trim();
  if ('brand_names' in data) data.brand_names = cleanBrands(data.brand_names);
  if ('safety_classes' in data) data.safety_classes = [...new Set((data.safety_classes as string[]) ?? [])];
  return data;
};

export const createItem = async (body: Record<string, unknown>, actor: Actor) => {
  const data = dataOf(body);
  const row = await repo.create({
    ...(data as Omit<Prisma.DrugCatalogItemUncheckedCreateInput, 'organization_id'>),
    organization_id: actor.organization_id,
    generic_name: data.generic_name as string,
    form: data.form as Prisma.DrugCatalogItemUncheckedCreateInput['form'],
    route: data.route as Prisma.DrugCatalogItemUncheckedCreateInput['route'],
    strength: data.strength as string,
    search_text: buildSearchText(data as { generic_name: string; generic_name_ar?: string | null; brand_names?: string[] }),
    is_system: false,
    created_by: actor.id,
  });
  return toDrug(row);
};

/** RX13: a seeded entry keeps its identity — sending a different generic name, form, strength or route answers 422. */
export const updateItem = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const existing = await getItem(id, organization_id);
  const data = dataOf(body);
  if (existing.is_system) {
    const changed = IDENTITY_FIELDS.filter((field) => field in data && data[field] !== existing[field]);
    if (changed.length > 0) throw new AppError(422, 'drug_catalog.identity_locked', changed.map((field) => ({ field, key: 'drug_catalog.identity_locked' })));
  }
  const merged = { ...existing, ...data } as { generic_name: string; generic_name_ar: string | null; brand_names: string[] };
  return toDrug(await repo.update(id, { ...(data as Prisma.DrugCatalogItemUncheckedUpdateInput), search_text: buildSearchText(merged) }));
};

/** Idempotent: activating an active entry (or deactivating an inactive one) just returns it. Never a deletion. */
export const setActive = async (id: string, is_active: boolean, organization_id: string) => {
  const existing = await getItem(id, organization_id);
  if (existing.is_active === is_active) return toDrug(existing);
  return toDrug(await repo.update(id, { is_active }));
};

/**
 * RX13: insert-only seeding — every entry whose `seed_key` the organisation lacks is added with `is_system = true`; existing
 * rows are never updated, so the clinic's edits survive later releases. Runs as that organisation (row-level security).
 * Returns how many rows were added.
 */
export const seedEntries = (organization_id: string, entries: readonly DrugSeed[]): Promise<number> =>
  runAsOrganization(organization_id, async () => {
    const have = await repo.existingSeedKeys(organization_id);
    const missing = entries.filter((e) => !have.has(e.seed_key));
    for (let i = 0; i < missing.length; i += SEED_CHUNK) {
      await repo.createMany(
        missing.slice(i, i + SEED_CHUNK).map((e) => ({
          ...e,
          organization_id,
          brand_names: [...e.brand_names],
          safety_classes: [...e.safety_classes],
          search_text: buildSearchText(e),
          controlled: false,
          is_system: true,
        })),
      );
    }
    return missing.length;
  });
