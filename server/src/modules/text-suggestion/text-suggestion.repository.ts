import type { Prisma, TextSuggestionContext } from '@prisma/client';
import prisma from '../../config/db';
import { LIST_LIMIT } from './text-suggestion.constants';

/** The columns a response is built from (`user_id` only to tell `clinic` from `mine`; never the search text). */
const PUBLIC_SELECT = {
  id: true, user_id: true, context: true, language: true, title: true, body: true, sort_order: true, is_active: true,
  created_at: true, updated_at: true,
} satisfies Prisma.TextSuggestionSelect;

export type PublicRow = Prisma.TextSuggestionGetPayload<{ select: typeof PUBLIC_SELECT }>;

/** A clinic-wide list for the managers holds every kind of field — a little more room than one dialog's list. */
const MANAGE_LIMIT = LIST_LIMIT * 4;

/**
 * 040 (MVP v1.36 §3 S3): what the dialog offers — the active clinic-wide rows of the context and the caller's own, never
 * a deleted one; clinic-wide rows first, then by order and title. The search text comes along for the folded search.
 */
export const listVisible = (organization_id: string, user_id: string, context: TextSuggestionContext) =>
  prisma.textSuggestion.findMany({
    where: { organization_id, context, is_active: true, deleted_at: null, OR: [{ user_id: null }, { user_id }] },
    select: { ...PUBLIC_SELECT, search_text: true },
    orderBy: [{ user_id: { sort: 'asc', nulls: 'first' } }, { sort_order: 'asc' }, { title: 'asc' }],
    take: LIST_LIMIT,
  });

/** S7: the clinic-wide rows, switched-off ones included, of one context or of all. */
export const listClinic = (organization_id: string, context: TextSuggestionContext | null) =>
  prisma.textSuggestion.findMany({
    where: { organization_id, user_id: null, deleted_at: null, ...(context ? { context } : {}) },
    select: PUBLIC_SELECT,
    orderBy: [{ context: 'asc' }, { sort_order: 'asc' }, { title: 'asc' }],
    take: MANAGE_LIMIT,
  });

/** A row of the organisation, deleted or not (another clinic's id reads as absent). */
export const findById = (id: string, organization_id: string) =>
  prisma.textSuggestion.findFirst({ where: { id, organization_id }, select: { ...PUBLIC_SELECT, deleted_at: true } });

export const findPublic = (id: string, organization_id: string) =>
  prisma.textSuggestion.findFirst({ where: { id, organization_id, deleted_at: null }, select: PUBLIC_SELECT });

/** S6: the person's personal suggestions that still count. */
export const countPersonal = (organization_id: string, user_id: string) =>
  prisma.textSuggestion.count({ where: { organization_id, user_id, deleted_at: null } });

/** The highest order in one list (a context's clinic-wide rows, or one person's), or null when it is empty. */
export const lastSortOrder = async (organization_id: string, context: TextSuggestionContext, user_id: string | null): Promise<number | null> =>
  (await prisma.textSuggestion.aggregate({ where: { organization_id, context, user_id, deleted_at: null }, _max: { sort_order: true } }))._max.sort_order;

export const create = (data: Prisma.TextSuggestionUncheckedCreateInput) => prisma.textSuggestion.create({ data, select: PUBLIC_SELECT });

/** Writes only a live row (never check-then-write): 0 = it was deleted meanwhile. */
export const updateLive = async (id: string, organization_id: string, data: Prisma.TextSuggestionUncheckedUpdateManyInput): Promise<number> =>
  (await prisma.textSuggestion.updateMany({ where: { id, organization_id, deleted_at: null }, data })).count;

/** Soft delete of a live row; 0 = already deleted. */
export const softDelete = async (id: string, organization_id: string, deleted_at: Date): Promise<number> =>
  (await prisma.textSuggestion.updateMany({ where: { id, organization_id, deleted_at: null }, data: { deleted_at } })).count;

/** S8: the starter rows the organisation already has (live, switched off or deleted alike). */
export const existingSeedKeys = async (organization_id: string): Promise<Set<string>> => {
  const rows = await prisma.textSuggestion.findMany({ where: { organization_id, seed_key: { not: null } }, select: { seed_key: true } });
  return new Set(rows.map((r) => r.seed_key as string));
};

/**
 * Every seeded sentence of the organisation with what it holds now - the input to the content-pack decision
 * (docs/agents/content-packs.md). `deleted_at` is the clinic's state, not the pack's.
 */
export const seedRows = (organization_id: string) =>
  prisma.textSuggestion.findMany({
    where: { organization_id, seed_key: { not: null } },
    select: { id: true, seed_key: true, seed_hash: true, deleted_at: true, context: true, language: true, title: true, body: true },
  });

/** Writes a later release's wording over a sentence that still matches what the product shipped last time. */
export const writeSeedContent = (id: string, organization_id: string, data: Prisma.TextSuggestionUncheckedUpdateManyInput): Promise<number> =>
  updateLive(id, organization_id, data);

/** Records the fingerprint without changing the text: an adopted legacy row, or an update the owner kept their own wording for. */
export const setSeedHash = (id: string, organization_id: string, seed_hash: string): Promise<number> =>
  updateLive(id, organization_id, { seed_hash });

/** Insert-only; a concurrent seed of the same organisation is absorbed by the unique `(organization_id, seed_key)`. */
export const createMany = (data: Prisma.TextSuggestionCreateManyInput[]) => prisma.textSuggestion.createMany({ data, skipDuplicates: true });
