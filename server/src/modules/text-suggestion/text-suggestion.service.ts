import type { Prisma, TextSuggestionContext, TextSuggestionLanguage } from '@prisma/client';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { foldSearchText } from '../../shared/arabic';
import { pick } from '../../shared/validation';
import { runAsOrganization } from '../../shared/request-context';
import { logger } from '../../config/logger';
import * as repo from './text-suggestion.repository';
import { TEXT_SUGGESTION_SEED, type TextSuggestionSeed } from './text-suggestion.seed';
import { fingerprint, reconcile, summarise, type PackDecision } from '../content-pack/content-pack';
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
 * What a pack sentence ships, and exactly what a later release writes back over a row that still matches it.
 * `sort_order`, `is_active` and `deleted_at` are the clinic's state and are deliberately absent: an update never
 * reorders a sentence, switches it on or brings a deleted one back.
 */
const seedContent = (entry: { title: string; body: string }) => ({ title: entry.title, body: entry.body });

/** The decision for every sentence of the pack against what this organisation holds now (docs/agents/content-packs.md). */
const decide = async (organization_id: string) => {
  const rows = await repo.seedRows(organization_id);
  const decisions = reconcile(
    TEXT_SUGGESTION_SEED.map((entry) => ({ seed_key: entry.seed_key, content: seedContent(entry) })),
    rows.map((row) => ({
      seed_key: row.seed_key as string,
      deleted: row.deleted_at !== null,
      content: seedContent(row),
      seed_hash: row.seed_hash,
    })),
  );
  return { rows: new Map(rows.map((row) => [row.seed_key as string, row])), decisions };
};

/**
 * S8, extended (#604): seeding inserts the sentences the clinic does not have, and now also carries a later release's
 * correction to the ones it does have - but only over a row whose text is still exactly what the product shipped last
 * time. A sentence the clinic edited is left alone and listed by `contentUpdates`; one the clinic deleted is never
 * brought back. Returns how many rows were added.
 */
const seedOrganizationIn = async (organization_id: string): Promise<number> => {
  const { rows, decisions } = await decide(organization_id);
  const byKey = new Map(TEXT_SUGGESTION_SEED.map((entry) => [entry.seed_key, entry]));
  const inserts: Prisma.TextSuggestionCreateManyInput[] = [];

  for (const decision of decisions) {
    const entry = byKey.get(decision.seed_key) as TextSuggestionSeed;
    if (decision.action === 'insert') {
      inserts.push({
        organization_id,
        user_id: null,
        seed_key: entry.seed_key,
        context: entry.context,
        language: entry.language,
        ...seedContent(entry),
        sort_order: entry.sort_order,
        search_text: buildSearchText(entry.title, entry.body),
        seed_hash: decision.fingerprint,
      });
      continue;
    }
    const row = rows.get(decision.seed_key);
    if (!row) continue;
    if (decision.action === 'update') {
      await repo.writeSeedContent(row.id, organization_id, {
        ...seedContent(entry),
        search_text: buildSearchText(entry.title, entry.body),
        seed_hash: decision.fingerprint,
      });
    } else if (decision.action === 'adopt') {
      // Seeded before `seed_hash` existed and still identical to the pack: record the provenance, change no text.
      await repo.setSeedHash(row.id, organization_id, decision.fingerprint);
    }
  }

  if (inserts.length > 0) await repo.createMany(inserts);

  // #604: a release says what it did to this clinic's wording, once, instead of changing it silently.
  const summary = summarise(decisions);
  if (summary.added || summary.updated || summary.adopted || summary.to_review) {
    logger.info('Shipped wording reconciled', { pack: 'text-suggestions', organization_id, ...summary });
  }
  return inserts.length;
};

/**
 * The sentences where the product changed the shipped wording and the clinic had changed it too: the owner's decision
 * list. Nothing here has been written; each one waits for "use the new wording" or "keep mine".
 */
export const contentUpdates = async (organization_id: string) => {
  const { rows, decisions } = await decide(organization_id);
  const byKey = new Map(TEXT_SUGGESTION_SEED.map((entry) => [entry.seed_key, entry]));
  return decisions
    .filter((decision): decision is Extract<PackDecision, { action: 'review' }> => decision.action === 'review')
    .map((decision) => {
      const entry = byKey.get(decision.seed_key) as TextSuggestionSeed;
      const row = rows.get(decision.seed_key);
      return {
        seed_key: decision.seed_key,
        reason: decision.reason,
        context: entry.context,
        language: entry.language,
        shipped: seedContent(entry),
        current: row ? seedContent(row) : null,
      };
    });
};

/** The sentence of the pack and the clinic's row for it, or 404 - an unknown key is absent, never created. */
const updateTarget = async (seed_key: string, organization_id: string) => {
  const entry = TEXT_SUGGESTION_SEED.find((candidate) => candidate.seed_key === seed_key);
  if (!entry) throw notFound('errors.text_suggestion_not_found');
  const row = (await repo.seedRows(organization_id)).find((candidate) => candidate.seed_key === seed_key);
  if (!row || row.deleted_at) throw notFound('errors.text_suggestion_not_found');
  return { entry, row };
};

/** The owner chose the new wording: the shipped text replaces theirs, and the fingerprint records the decision. */
export const applyContentUpdate = async (seed_key: string, organization_id: string) => {
  const { entry, row } = await updateTarget(seed_key, organization_id);
  const content = seedContent(entry);
  await repo.writeSeedContent(row.id, organization_id, { ...content, search_text: buildSearchText(entry.title, entry.body), seed_hash: fingerprint(content) });
  return { seed_key, id: row.id, applied: true };
};

/** The owner keeps their own wording: the new fingerprint is recorded, no text changes, and the sentence stops being raised. */
export const keepContentUpdate = async (seed_key: string, organization_id: string) => {
  const { entry, row } = await updateTarget(seed_key, organization_id);
  await repo.setSeedHash(row.id, organization_id, fingerprint(seedContent(entry)));
  return { seed_key, id: row.id, kept: true };
};

/** Seeds one organisation's starter sentences as that organisation (row-level security). */
export const seedOrganization = (organization_id: string): Promise<number> =>
  runAsOrganization(organization_id, () => seedOrganizationIn(organization_id));
