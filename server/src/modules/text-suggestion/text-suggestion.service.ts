import type { Prisma, TextSuggestionContext, TextSuggestionLanguage } from '@prisma/client';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { foldSearchText } from '../../shared/arabic';
import { pick } from '../../shared/validation';
import { runAsOrganization } from '../../shared/request-context';
import * as repo from './text-suggestion.repository';
import { TEXT_SUGGESTION_SEED } from './text-suggestion.seed';
import { MAX_PERSONAL_PER_USER, SORT_STEP, UPDATE_FIELDS, type TextSuggestionScope } from './text-suggestion.constants';

/** Who asks: the member, their organisation, and whether they hold Text Suggestions Write (clinic-wide rows). */
export interface Actor {
  id: string;
  organization_id: string;
  canWrite: boolean;
}

export interface ListQuery {
  context: TextSuggestionContext;
  q?: string;
}

export interface CreateInput {
  context: TextSuggestionContext;
  language: TextSuggestionLanguage;
  title: string;
  body: string;
  scope: TextSuggestionScope;
}

/** 040 (MVP v1.36 §3 S4): title and text folded as the catalogue's search — stored, never returned. */
export const buildSearchText = (title: string, body: string) => foldSearchText(`${title} ${body}`);

/** The API shape: whose it is (`clinic` / `mine`) instead of the owner's id. */
const serialize = (row: repo.PublicRow) => ({
  id: row.id,
  context: row.context,
  language: row.language,
  title: row.title,
  body: row.body,
  sort_order: row.sort_order,
  is_active: row.is_active,
  scope: (row.user_id ? 'mine' : 'clinic') as TextSuggestionScope,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const termsOf = (q: string | undefined) => (q ? foldSearchText(q).split(' ').filter(Boolean) : []);

/**
 * S3–S4: the active clinic-wide suggestions of the context and the caller's own; with `q`, those whose title or text
 * holds every folded word (the list is small — a clinic keeps a few dozen per kind of field — so it is filtered here,
 * with no pattern characters to escape).
 */
export const list = async (actor: Actor, query: ListQuery) => {
  const terms = termsOf(query.q);
  const rows = await repo.listVisible(actor.organization_id, actor.id, query.context);
  return { items: rows.filter((row) => terms.every((term) => row.search_text.includes(term))).map(serialize) };
};

/** S7: the managers' list — clinic-wide rows only (personal ones are private, S6), switched-off ones included. */
export const manage = async (organization_id: string, context: TextSuggestionContext | undefined) => ({
  items: (await repo.listClinic(organization_id, context ?? null)).map(serialize),
});

/** S6–S7: `mine` for every reader (up to the personal limit), `clinic` with Text Suggestions Write; placed last in its list. */
export const create = async (actor: Actor, input: CreateInput) => {
  if (input.scope === 'clinic' && !actor.canWrite) throw forbidden();
  const user_id = input.scope === 'mine' ? actor.id : null;
  if (user_id && (await repo.countPersonal(actor.organization_id, user_id)) >= MAX_PERSONAL_PER_USER) {
    throw conflict('errors.text_suggestion_limit');
  }
  const last = await repo.lastSortOrder(actor.organization_id, input.context, user_id);
  const row = await repo.create({
    organization_id: actor.organization_id,
    user_id,
    context: input.context,
    language: input.language,
    title: input.title,
    body: input.body,
    sort_order: (last ?? 0) + SORT_STEP,
    search_text: buildSearchText(input.title, input.body),
  });
  return serialize(row);
};

/**
 * S6–S7: a personal suggestion exists only for its owner (404 to anyone else, Owners included); a clinic-wide one needs
 * Text Suggestions Write — asked before whether it is still there, so a refusal never depends on another user's delete.
 */
const writableRow = async (id: string, actor: Actor) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row || (row.user_id !== null && row.user_id !== actor.id)) throw notFound('errors.text_suggestion_not_found');
  if (row.user_id === null && !actor.canWrite) throw forbidden();
  if (row.deleted_at) throw notFound('errors.text_suggestion_not_found');
  return row;
};

export const update = async (id: string, actor: Actor, body: Record<string, unknown>) => {
  const row = await writableRow(id, actor);
  const data = pick(body, UPDATE_FIELDS) as Prisma.TextSuggestionUncheckedUpdateManyInput;
  const title = typeof data.title === 'string' ? data.title : row.title;
  const text = typeof data.body === 'string' ? data.body : row.body;
  const changed = await repo.updateLive(id, actor.organization_id, { ...data, search_text: buildSearchText(title, text) });
  const updated = changed > 0 ? await repo.findPublic(id, actor.organization_id) : null;
  if (!updated) throw notFound('errors.text_suggestion_not_found');
  return serialize(updated);
};

/** S9: a soft delete; the answer carries `deleted_at` so the audit entry shows the change. */
export const remove = async (id: string, actor: Actor) => {
  await writableRow(id, actor);
  const deleted_at = new Date();
  if ((await repo.softDelete(id, actor.organization_id, deleted_at)) === 0) throw notFound('errors.text_suggestion_not_found');
  return { id, deleted_at };
};

/**
 * S8: insert-only seeding. Every starter sentence whose `seed_key` the organisation does not have yet is added
 * clinic-wide; existing rows (edited, switched off or deleted) are never touched. Returns how many rows were added.
 */
const seedOrganizationIn = async (organization_id: string): Promise<number> => {
  const have = await repo.existingSeedKeys(organization_id);
  const missing = TEXT_SUGGESTION_SEED.filter((s) => !have.has(s.seed_key));
  if (missing.length > 0) {
    await repo.createMany(
      missing.map((s) => ({
        organization_id,
        user_id: null,
        seed_key: s.seed_key,
        context: s.context,
        language: s.language,
        title: s.title,
        body: s.body,
        sort_order: s.sort_order,
        search_text: buildSearchText(s.title, s.body),
      })),
    );
  }
  return missing.length;
};

/** Seeds one organisation's starter sentences as that organisation (row-level security). */
export const seedOrganization = (organization_id: string): Promise<number> =>
  runAsOrganization(organization_id, () => seedOrganizationIn(organization_id));
