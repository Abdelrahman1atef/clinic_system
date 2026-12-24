import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { MOST_USED_LIMIT, SEARCH_LIMIT } from './clinical-catalog.constants';
import type { CatalogStatus } from './clinical-catalog.constants';

/** The columns every catalogue response carries (no `search_text`, no organisation). */
const ITEM_COLUMNS = Prisma.sql`c.id, c.kind, c.code_system, c.code, c.name, c.name_ar, c.synonyms, c.dental_condition, c.tooth_status, c.is_system, c.is_active`;

const kindFilter = (kind: string | null) => (kind ? Prisma.sql`AND c.kind = ${kind}::"ClinicalFindingKind"` : Prisma.sql`AND c.kind <> 'allergy'`);

/** `%`, `_` and `\` typed by a user are literal characters, not LIKE wildcards. */
const escapeLike = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`);

export interface CatalogRow {
  id: string;
  kind: string;
  code_system: string;
  code: string | null;
  name: string;
  name_ar: string;
  synonyms: string[];
  dental_condition: string | null;
  tooth_status: string | null;
  is_system: boolean;
  is_active: boolean;
}

/**
 * Research R5: every folded term must occur in `search_text` (code, English, Arabic and synonyms, already
 * folded). Ranking: code prefix first, then the earliest match position of the first term, then name.
 */
export const search = (organization_id: string, terms: string[], kind: string | null) => {
  const first = terms[0];
  const matches = terms.map((t) => Prisma.sql`AND c.search_text LIKE ${`%${escapeLike(t)}%`}`);
  return prisma.$queryRaw<CatalogRow[]>(Prisma.sql`
    SELECT ${ITEM_COLUMNS}
    FROM clinical_catalog_items c
    WHERE c.organization_id = ${organization_id}::uuid AND c.is_active = true ${kindFilter(kind)} ${Prisma.join(matches, ' ')}
    ORDER BY COALESCE(lower(c.code) LIKE ${`${escapeLike(first)}%`}, false) DESC, strpos(c.search_text, ${first}) ASC, c.name ASC
    LIMIT ${SEARCH_LIMIT}`);
};

/** Research R5: the organisation's most used active entries of a kind since `since`. */
export const mostUsed = (organization_id: string, kind: string | null, since: Date) =>
  prisma.$queryRaw<CatalogRow[]>(Prisma.sql`
    SELECT ${ITEM_COLUMNS}
    FROM clinical_catalog_items c
    JOIN (
      SELECT d.catalog_item_id, count(*) AS uses
      FROM diagnoses d
      JOIN encounters e ON e.id = d.encounter_id
      JOIN branches b ON b.id = e.branch_id
      WHERE b.organization_id = ${organization_id}::uuid AND d.deleted_at IS NULL
        AND d.catalog_item_id IS NOT NULL AND d.created_at > ${since}
      GROUP BY d.catalog_item_id
    ) u ON u.catalog_item_id = c.id
    WHERE c.organization_id = ${organization_id}::uuid AND c.is_active = true ${kindFilter(kind)}
    ORDER BY u.uses DESC, c.name ASC
    LIMIT ${MOST_USED_LIMIT}`);

export interface ListFilter {
  organization_id: string;
  terms: string[];
  kind: string | null;
  status: CatalogStatus;
  skip: number;
  take: number;
}

const PUBLIC_SELECT = {
  id: true, kind: true, code_system: true, code: true, name: true, name_ar: true, synonyms: true,
  dental_condition: true, tooth_status: true, is_system: true, is_active: true,
} satisfies Prisma.ClinicalCatalogItemSelect;

/** Admin listing (research R11): paginated, filtered by kind / status / folded search terms. */
export const list = async (filter: ListFilter) => {
  const where: Prisma.ClinicalCatalogItemWhereInput = {
    organization_id: filter.organization_id,
    ...(filter.kind ? { kind: filter.kind as Prisma.ClinicalCatalogItemWhereInput['kind'] } : {}),
    ...(filter.status === 'all' ? {} : { is_active: filter.status === 'active' }),
    ...(filter.terms.length ? { AND: filter.terms.map((t) => ({ search_text: { contains: t } })) } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.clinicalCatalogItem.findMany({
      where, select: PUBLIC_SELECT, orderBy: [{ kind: 'asc' }, { code: 'asc' }, { name: 'asc' }], skip: filter.skip, take: filter.take,
    }),
    prisma.clinicalCatalogItem.count({ where }),
  ]);
  return { items, total };
};

/** Scoped by organisation, so another clinic's id looks like a 404. */
export const findById = (id: string, organization_id: string) =>
  prisma.clinicalCatalogItem.findFirst({ where: { id, organization_id } });

export const findByCode = (organization_id: string, code_system: 'icd10_cm' | 'local', code: string, excludeId?: string) =>
  prisma.clinicalCatalogItem.findFirst({ where: { organization_id, code_system, code, ...(excludeId ? { id: { not: excludeId } } : {}) } });

/** 021 research R12: the organisation's active entries carrying these codes of a code system (inactive ones are left out). */
export const findActiveByCodes = (organization_id: string, code_system: 'icd10_cm' | 'local', codes: readonly string[]) =>
  prisma.clinicalCatalogItem.findMany({
    where: { organization_id, code_system, code: { in: [...codes] }, is_active: true },
    select: { id: true, code: true, name: true, name_ar: true, kind: true },
  });

export const create = (data: Prisma.ClinicalCatalogItemUncheckedCreateInput) =>
  prisma.clinicalCatalogItem.create({ data, select: PUBLIC_SELECT });

export const update = (id: string, data: Prisma.ClinicalCatalogItemUncheckedUpdateInput) =>
  prisma.clinicalCatalogItem.update({ where: { id }, data, select: PUBLIC_SELECT });

export const setActive = (id: string, is_active: boolean) =>
  prisma.clinicalCatalogItem.update({ where: { id }, data: { is_active }, select: PUBLIC_SELECT });

export const existingSeedKeys = async (organization_id: string): Promise<Set<string>> => {
  const rows = await prisma.clinicalCatalogItem.findMany({
    where: { organization_id, seed_key: { not: null } },
    select: { seed_key: true },
  });
  return new Set(rows.map((r) => r.seed_key as string));
};

/**
 * Every seeded row of the organisation with what it holds now — the input to the content-pack decision
 * (docs/agents/content-packs.md). `is_active` is the clinic's state, not the pack's.
 */
export const seedRows = (organization_id: string) =>
  prisma.clinicalCatalogItem.findMany({
    where: { organization_id, seed_key: { not: null } },
    select: {
      id: true, seed_key: true, seed_hash: true, is_active: true, kind: true, code_system: true,
      code: true, name: true, name_ar: true, synonyms: true, dental_condition: true, tooth_status: true,
    },
  });

/** Writes a later release's content over a row that still matches what the product shipped last time. */
export const writeSeedContent = (id: string, data: Prisma.ClinicalCatalogItemUncheckedUpdateInput) =>
  prisma.clinicalCatalogItem.update({ where: { id }, data });

/** Records the fingerprint without changing the content: an adopted legacy row, or an update the owner kept their own text for. */
export const setSeedHash = (id: string, seed_hash: string) =>
  prisma.clinicalCatalogItem.update({ where: { id }, data: { seed_hash } });

/** Insert-only; a concurrent seed of the same organisation is absorbed by the unique `(organization_id, seed_key)`. */
export const createMany = (data: Prisma.ClinicalCatalogItemCreateManyInput[]) =>
  prisma.clinicalCatalogItem.createMany({ data, skipDuplicates: true });

/** The response shape of one entry (used after an idempotent activate/deactivate). */
export const findPublicById = (id: string) => prisma.clinicalCatalogItem.findUniqueOrThrow({ where: { id }, select: PUBLIC_SELECT });
