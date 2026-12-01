import type { Prisma } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../shared/errors';
import { foldSearchText } from '../../shared/arabic';
import { pick } from '../../shared/validation';
import * as catalogRepository from './clinical-catalog.repository';
import { CLINICAL_CATALOG_SEED, type SeedEntry } from './clinical-catalog.seed';
import {
  CATALOG_CREATE_FIELDS, CATALOG_SYSTEM_EDITABLE, CATALOG_UPDATE_FIELDS, MOST_USED_DAYS, SEED_CHUNK,
} from './clinical-catalog.constants';
import type { CatalogStatus } from './clinical-catalog.constants';
import { runAsOrganization } from '../../shared/request-context';

export interface SearchQuery {
  q?: string;
  kind?: string;
  all?: boolean;
  include_inactive?: boolean;
  status?: CatalogStatus;
  page?: number;
  limit?: number;
}

/** Research R5: what a row is searched by — code, both names and synonyms, folded. */
export const buildSearchText = (item: { code?: string | null; name: string; name_ar: string; synonyms?: readonly string[] }) =>
  foldSearchText([item.code, item.name, item.name_ar, ...(item.synonyms ?? [])].filter(Boolean).join(' '));

const cleanSynonyms = (synonyms: unknown): string[] =>
  Array.isArray(synonyms) ? [...new Set(synonyms.map((s) => String(s).trim()).filter(Boolean))] : [];

const normaliseCode = (code: unknown) => (typeof code === 'string' && code.trim() !== '' ? code.trim().toUpperCase() : null);

const termsOf = (q: string | undefined) => (q ? foldSearchText(q).split(' ').filter(Boolean) : []);

/**
 * `GET /clinical-catalog` (contracts/endpoints.md). With `q`: up to 20 matches. Without `q`: the most used
 * entries of the last 90 days. `all=true`: the paginated admin listing; a status other than active needs
 * `clinical_catalog:write` (`canManage`).
 */
export const search = async (organization_id: string, query: SearchQuery, canManage: boolean) => {
  const kind = query.kind ?? null;
  const terms = termsOf(query.q);

  if (query.all) {
    const wanted: CatalogStatus = query.status ?? (query.include_inactive ? 'all' : 'active');
    const status: CatalogStatus = canManage ? wanted : 'active';
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const { items, total } = await catalogRepository.list({ organization_id, terms, kind, status, skip: (page - 1) * limit, take: limit });
    return { items, total, page, limit };
  }

  if (terms.length) return { items: await catalogRepository.search(organization_id, terms, kind) };

  const since = new Date(Date.now() - MOST_USED_DAYS * 24 * 60 * 60 * 1000);
  return { items: await catalogRepository.mostUsed(organization_id, kind, since), mode: 'most_used' as const };
};

/** An entry of the caller's organisation (404 otherwise — foreign ids look absent). */
export const getItem = async (id: string, organization_id: string) => {
  const item = await catalogRepository.findById(id, organization_id);
  if (!item) throw notFound('errors.catalog_item_not_found');
  return item;
};

/** Research R1: the encounter service snapshots an active entry of the organisation. */
export const findActiveForOrg = async (id: string, organization_id: string) => {
  const item = await getItem(id, organization_id);
  if (!item.is_active) throw badRequest('errors.catalog_item_inactive');
  return item;
};

/**
 * 021 research R12 (MVP v1.16 §9 rule 22): the organisation's active ICD-10-CM entries for the codes of the chart-derived
 * suggestion table, by code. A code the organisation deactivated (or never had) is absent.
 */
export const findActiveByCodes = async (organization_id: string, codes: readonly string[]) => {
  if (codes.length === 0) return new Map<string, Awaited<ReturnType<typeof catalogRepository.findActiveByCodes>>[number]>();
  const items = await catalogRepository.findActiveByCodes(organization_id, 'icd10_cm', codes);
  return new Map(items.filter((item) => item.code).map((item) => [item.code as string, item]));
};

const assertOneMapping =(mapping: { dental_condition?: unknown; tooth_status?: unknown }) => {
  if (mapping.dental_condition && mapping.tooth_status) throw badRequest('errors.catalog_mapping_one');
};

const assertCodeFree = async (organization_id: string, code_system: 'icd10_cm' | 'local', code: string | null, excludeId?: string) => {
  if (!code) return;
  if (await catalogRepository.findByCode(organization_id, code_system, code, excludeId)) throw conflict('errors.catalog_code_taken');
};

export const createItem = async (body: Record<string, unknown>, organization_id: string) => {
  const data = pick(body, CATALOG_CREATE_FIELDS) as Record<string, unknown>;
  assertOneMapping(data);
  if (data.kind === 'allergy' && (data.dental_condition || data.tooth_status || data.code_system === 'icd10_cm')) {
    throw badRequest('errors.catalog_item_kind_mismatch');
  }
  const code_system = (data.code_system ?? 'local') as 'icd10_cm' | 'local';
  const code = normaliseCode(data.code);
  await assertCodeFree(organization_id, code_system, code);
  const item = {
    organization_id,
    kind: data.kind as Prisma.ClinicalCatalogItemUncheckedCreateInput['kind'],
    code_system,
    code,
    name: data.name as string,
    name_ar: data.name_ar as string,
    synonyms: cleanSynonyms(data.synonyms),
    dental_condition: (data.dental_condition ?? null) as Prisma.ClinicalCatalogItemUncheckedCreateInput['dental_condition'],
    tooth_status: (data.tooth_status ?? null) as Prisma.ClinicalCatalogItemUncheckedCreateInput['tooth_status'],
    is_system: false,
  };
  return catalogRepository.create({ ...item, search_text: buildSearchText(item) });
};

export const updateItem = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const existing = await getItem(id, organization_id);
  const data = pick(body, CATALOG_UPDATE_FIELDS) as Record<string, unknown>;

  // `code_system` never changes, and a seeded entry keeps everything but the Arabic name, synonyms and mapping.
  const locked = existing.is_system ? Object.keys(data).filter((k) => !(CATALOG_SYSTEM_EDITABLE as readonly string[]).includes(k)) : [];
  if (locked.length || 'code_system' in data) throw badRequest('errors.catalog_system_field');

  const merged = { ...existing, ...data } as typeof existing;
  if ((existing.kind === 'allergy') !== (merged.kind === 'allergy') ||
      (merged.kind === 'allergy' && (merged.dental_condition || merged.tooth_status))) {
    throw badRequest('errors.catalog_item_kind_mismatch');
  }
  assertOneMapping(merged);
  const patch = { ...data } as Prisma.ClinicalCatalogItemUncheckedUpdateInput;
  if ('code' in data) {
    const code = normaliseCode(data.code);
    if (code !== existing.code) await assertCodeFree(organization_id, existing.code_system, code, id);
    patch.code = code;
    merged.code = code;
  }
  if ('synonyms' in data) {
    const synonyms = cleanSynonyms(data.synonyms);
    patch.synonyms = synonyms;
    merged.synonyms = synonyms;
  }
  patch.search_text = buildSearchText(merged);
  return catalogRepository.update(id, patch);
};

/** Idempotent: activating an active entry (or deactivating an inactive one) just returns it. */
export const setActive = async (id: string, is_active: boolean, organization_id: string) => {
  const existing = await getItem(id, organization_id);
  if (existing.is_active === is_active) return catalogRepository.findPublicById(id);
  return catalogRepository.setActive(id, is_active);
};

/**
 * Research R6: insert-only seeding. Every seed entry whose `seed_key` is missing for the organisation is
 * added with `is_system = true`; existing rows are never updated, so clinic edits survive later releases.
 * Returns how many rows were added.
 */
const seedEntriesIn = async (organization_id: string, entries: readonly SeedEntry[]): Promise<number> => {
  const have = await catalogRepository.existingSeedKeys(organization_id);
  const missing = entries.filter((e) => !have.has(e.seed_key));
  for (let i = 0; i < missing.length; i += SEED_CHUNK) {
    await catalogRepository.createMany(
      missing.slice(i, i + SEED_CHUNK).map((e) => ({
        organization_id,
        seed_key: e.seed_key,
        kind: e.kind,
        code_system: e.code_system,
        code: e.code,
        name: e.name,
        name_ar: e.name_ar,
        synonyms: [...e.synonyms],
        search_text: buildSearchText(e),
        dental_condition: e.dental_condition ?? null,
        tooth_status: e.tooth_status ?? null,
        is_system: true,
      })),
    );
  }
  return missing.length;
};

const seedOrganizationIn = (organization_id: string): Promise<number> => seedEntriesIn(organization_id, CLINICAL_CATALOG_SEED);

/** 038 (§27.1 DM3): a specialty module's own entries, inserted the same insert-only way, as that organisation. */
export const seedEntries = (organization_id: string, entries: readonly SeedEntry[]): Promise<number> =>
  runAsOrganization(organization_id, () => seedEntriesIn(organization_id, entries));

/** 028: seeds one organisation's catalogue as that organisation (row-level security). */
export const seedOrganization = (organization_id: string): Promise<number> =>
  runAsOrganization(organization_id, () => seedOrganizationIn(organization_id));
