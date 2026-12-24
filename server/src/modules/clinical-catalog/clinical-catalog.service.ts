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
import { logger } from '../../config/logger';
import type { ClinicalCodeSystem, ClinicalFindingKind, ToothConditionType, ToothStatus } from '@prisma/client';
import { fingerprint, reconcile, summarise, type PackDecision } from '../content-pack/content-pack';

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
 * entries of the last 90 days. `all=true`: the paginated admin listing; every authenticated clinic member may read all statuses.
 */
export const search = async (organization_id: string, query: SearchQuery, _canManage: boolean) => {
  const kind = query.kind ?? null;
  const terms = termsOf(query.q);

  if (query.all) {
    const wanted: CatalogStatus = query.status ?? (query.include_inactive ? 'all' : 'active');
    const status: CatalogStatus = wanted;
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
 * What a pack entry ships, and exactly what a later release writes back over a row that still matches it.
 * `is_active` is the clinic's state and is deliberately absent: an update never switches an entry on or off.
 */
/** The shipped fields of one entry: the row's own shape, so a mistyped field is a compile error and not a silent no-op. */
type CatalogContent = {
  kind: ClinicalFindingKind;
  code_system: ClinicalCodeSystem;
  code: string | null;
  name: string;
  name_ar: string;
  synonyms: string[];
  dental_condition: ToothConditionType | null;
  tooth_status: ToothStatus | null;
};

const seedContent = (entry: {
  kind: ClinicalFindingKind; code_system: ClinicalCodeSystem; code: string | null; name: string; name_ar: string;
  synonyms: readonly string[]; dental_condition?: ToothConditionType | null; tooth_status?: ToothStatus | null;
}): CatalogContent => ({
  kind: entry.kind,
  code_system: entry.code_system,
  code: entry.code ?? null,
  name: entry.name,
  name_ar: entry.name_ar,
  synonyms: [...entry.synonyms],
  dental_condition: entry.dental_condition ?? null,
  tooth_status: entry.tooth_status ?? null,
});

/** The decision for every entry of a pack against what this organisation holds now (docs/agents/content-packs.md). */
const decide = async (organization_id: string, entries: readonly SeedEntry[]) => {
  const rows = await catalogRepository.seedRows(organization_id);
  const decisions = reconcile(
    entries.map((entry) => ({ seed_key: entry.seed_key, content: seedContent(entry) })),
    rows.map((row) => ({
      seed_key: row.seed_key as string,
      // A catalogue entry is never removed: switching it off is the clinic's state, it is not part of the content, and
      // the update leaves it off. Only a row that is gone is "removed", and then there is nothing to decide.
      deleted: false,
      content: seedContent(row),
      seed_hash: row.seed_hash,
    })),
  );
  return { rows: new Map(rows.map((row) => [row.seed_key as string, row])), decisions };
};

/**
 * Research R6, extended (#604): seeding inserts what the clinic does not have, and now also carries a later
 * release's correction to the entries it does have — but only over a row whose content is still exactly what
 * the product shipped last time. A row the clinic edited is left alone and listed by `contentUpdates` instead,
 * and a row the clinic switched off is never resurrected. Returns how many rows were added.
 */
const seedEntriesIn = async (organization_id: string, entries: readonly SeedEntry[]): Promise<number> => {
  const { rows, decisions } = await decide(organization_id, entries);
  const byKey = new Map(entries.map((entry) => [entry.seed_key, entry]));
  const inserts: Prisma.ClinicalCatalogItemCreateManyInput[] = [];

  for (const decision of decisions) {
    const entry = byKey.get(decision.seed_key) as SeedEntry;
    if (decision.action === 'insert') {
      inserts.push({
        organization_id,
        seed_key: entry.seed_key,
        ...seedContent(entry),
        search_text: buildSearchText(entry),
        is_system: true,
        seed_hash: decision.fingerprint,
      });
      continue;
    }
    const row = rows.get(decision.seed_key);
    if (!row) continue;
    if (decision.action === 'update') {
      await catalogRepository.writeSeedContent(row.id, {
        ...seedContent(entry),
        search_text: buildSearchText(entry),
        seed_hash: decision.fingerprint,
      });
    } else if (decision.action === 'adopt') {
      // Seeded before `seed_hash` existed and still identical to the pack: record the provenance, change no content.
      await catalogRepository.setSeedHash(row.id, decision.fingerprint);
    }
  }

  for (let i = 0; i < inserts.length; i += SEED_CHUNK) {
    await catalogRepository.createMany(inserts.slice(i, i + SEED_CHUNK));
  }

  // #604: a release says what it did to this clinic's content, once, instead of changing it silently.
  const summary = summarise(decisions);
  if (summary.added || summary.updated || summary.adopted || summary.to_review) {
    logger.info('Shipped clinical catalogue reconciled', { pack: 'clinical-catalog', organization_id, ...summary });
  }
  return inserts.length;
};

/**
 * The entries where the product changed the shipped content and the clinic had changed it too: the owner's decision
 * list. Nothing here has been written; each one waits for "use the new wording" or "keep mine".
 */
export const contentUpdates = async (organization_id: string) => {
  const { rows, decisions } = await decide(organization_id, CLINICAL_CATALOG_SEED);
  const byKey = new Map(CLINICAL_CATALOG_SEED.map((entry) => [entry.seed_key, entry]));
  return decisions
    .filter((decision): decision is Extract<PackDecision, { action: 'review' }> => decision.action === 'review')
    .map((decision) => {
      const entry = byKey.get(decision.seed_key) as SeedEntry;
      const row = rows.get(decision.seed_key);
      return {
        seed_key: decision.seed_key,
        reason: decision.reason,
        shipped: seedContent(entry),
        current: row ? seedContent(row) : null,
      };
    });
};

/** The entry of the pack and the clinic's row for it, or 404 - an unknown key is absent, never created. */
const updateTarget = async (seed_key: string, organization_id: string) => {
  const entry = CLINICAL_CATALOG_SEED.find((candidate) => candidate.seed_key === seed_key);
  if (!entry) throw notFound('errors.catalog_item_not_found');
  const row = (await catalogRepository.seedRows(organization_id)).find((candidate) => candidate.seed_key === seed_key);
  if (!row) throw notFound('errors.catalog_item_not_found');
  return { entry, row };
};

/** The owner chose the new wording: the shipped content replaces theirs, and the fingerprint records the decision. */
export const applyContentUpdate = async (seed_key: string, organization_id: string) => {
  const { entry, row } = await updateTarget(seed_key, organization_id);
  const content = seedContent(entry);
  await catalogRepository.writeSeedContent(row.id, { ...content, search_text: buildSearchText(entry), seed_hash: fingerprint(content) });
  return { seed_key, id: row.id, applied: true };
};

/** The owner keeps their own wording: the new fingerprint is recorded, no text changes, and the entry stops being raised. */
export const keepContentUpdate = async (seed_key: string, organization_id: string) => {
  const { entry, row } = await updateTarget(seed_key, organization_id);
  await catalogRepository.setSeedHash(row.id, fingerprint(seedContent(entry)));
  return { seed_key, id: row.id, kept: true };
};

/**
 * 038 (§27.1 DM3): a specialty module's own entries, seeded the same way as the shared pack - inserted when the clinic
 * lacks them, corrected when it never touched them, left alone when it did. `derm.seed.ts` is the caller.
 */
export const seedEntries = (organization_id: string, entries: readonly SeedEntry[]): Promise<number> =>
  runAsOrganization(organization_id, () => seedEntriesIn(organization_id, entries));

const seedOrganizationIn = (organization_id: string): Promise<number> => seedEntriesIn(organization_id, CLINICAL_CATALOG_SEED);

/** 028: seeds one organisation's catalogue as that organisation (row-level security). */
export const seedOrganization = (organization_id: string): Promise<number> =>
  runAsOrganization(organization_id, () => seedOrganizationIn(organization_id));
