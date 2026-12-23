/**
 * Pre-recorded clinic content that updates with the product (docs/agents/content-packs.md, #604).
 *
 * The product ships ready-made content — suggested wording, the clinical catalogue, the allergy list — and a
 * later release has to be able to correct it. A clinic may have edited an entry in the meantime, and a product
 * update must never overwrite a word a doctor wrote.
 *
 * The rule this file implements: **an update writes a row only while its content is still exactly what the
 * product shipped last time.** That is decided with one stored value per row, `seed_hash` — the fingerprint of
 * the shipped content the row last matched:
 *
 *   row missing                                 -> insert
 *   row deleted or switched off by the clinic   -> leave alone, never resurrect
 *   content == seed_hash                        -> the clinic never changed it: write the new content
 *   content != seed_hash                        -> the clinic edited it: never write; offer it for review
 *   seed_hash NULL (seeded before this column)  -> base unknown: adopt the fingerprint if the content already
 *                                                  matches the pack, otherwise treat it as edited
 *
 * `is_active`, `sort_order` and `deleted_at` are the clinic's state, not the pack's: they are not part of the
 * content passed here, so an update never switches an entry on or off and never reorders it.
 *
 * This module is pure: it reads nothing and writes nothing, so the decision can be tested without a database.
 */
import { createHash } from 'node:crypto';

/** The shipped content of one entry — exactly the fields an update writes back. */
export type ShippedContent = Record<string, unknown>;

export interface PackEntry {
  seed_key: string;
  content: ShippedContent;
}

export interface PackRow {
  seed_key: string;
  /** The clinic removed or switched the entry off (text suggestions are soft-deleted; catalogue rows are deactivated). */
  deleted: boolean;
  content: ShippedContent;
  seed_hash: string | null;
}

export type SkipReason = 'removed-by-clinic' | 'current';
export type ReviewReason = 'edited' | 'unknown-base';

export type PackDecision =
  | { seed_key: string; action: 'insert'; fingerprint: string }
  | { seed_key: string; action: 'skip'; reason: SkipReason }
  | { seed_key: string; action: 'update'; fingerprint: string }
  | { seed_key: string; action: 'adopt'; fingerprint: string }
  | { seed_key: string; action: 'review'; reason: ReviewReason; fingerprint: string };

/**
 * A stable serialisation: object keys sorted, arrays in their own order. `JSON.stringify` alone would let two
 * different contents hash the same (key order) and would silently drop an `undefined`, so an undefined value is
 * refused rather than skipped.
 */
export const canonicalJson = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    entries.forEach(([key, item]) => {
      if (item === undefined) throw new Error(`content-pack: undefined value for "${key}"`);
    });
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

/** The fingerprint of one entry's shipped content (SHA-256, hex). */
export const fingerprint = (content: ShippedContent): string =>
  createHash('sha256').update(canonicalJson(content), 'utf8').digest('hex');

/** What to do with one row. `row` is `null` when the clinic has no row for the entry. */
export const classify = (entry: PackEntry, row: PackRow | null): PackDecision => {
  const shipped = fingerprint(entry.content);
  if (!row) return { seed_key: entry.seed_key, action: 'insert', fingerprint: shipped };
  if (row.deleted) return { seed_key: entry.seed_key, action: 'skip', reason: 'removed-by-clinic' };

  const current = fingerprint(row.content);
  if (row.seed_hash === shipped) return { seed_key: entry.seed_key, action: 'skip', reason: 'current' };
  // The row is still exactly what we shipped last time: a clean update, nothing of the clinic's to lose.
  if (row.seed_hash !== null && row.seed_hash === current) return { seed_key: entry.seed_key, action: 'update', fingerprint: shipped };
  // Seeded before `seed_hash` existed. If it already matches the pack there is nothing to change but the provenance.
  if (row.seed_hash === null && current === shipped) return { seed_key: entry.seed_key, action: 'adopt', fingerprint: shipped };
  return {
    seed_key: entry.seed_key,
    action: 'review',
    reason: row.seed_hash === null ? 'unknown-base' : 'edited',
    fingerprint: shipped,
  };
};

/** Every entry of a pack, decided against the rows the clinic has. */
export const reconcile = (entries: readonly PackEntry[], rows: readonly PackRow[]): PackDecision[] => {
  const byKey = new Map(rows.map((row) => [row.seed_key, row]));
  return entries.map((entry) => classify(entry, byKey.get(entry.seed_key) ?? null));
};

/** The entries an owner still has to decide on: the clinic changed them and the pack changed them. */
export const pendingReview = (decisions: readonly PackDecision[]): PackDecision[] =>
  decisions.filter((decision) => decision.action === 'review');

/** A one-line summary for the boot log, so a release says what it did to a clinic's content. */
export const summarise = (decisions: readonly PackDecision[]) => {
  const count = (action: PackDecision['action']) => decisions.filter((d) => d.action === action).length;
  return {
    added: count('insert'),
    updated: count('update'),
    to_review: count('review'),
    adopted: count('adopt'),
    unchanged: decisions.filter((d) => d.action === 'skip' && d.reason === 'current').length,
    kept_as_removed: decisions.filter((d) => d.action === 'skip' && d.reason === 'removed-by-clinic').length,
  };
};
