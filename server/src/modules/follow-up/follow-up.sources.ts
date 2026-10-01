/**
 * Spec §9 rule 19 (v1.15) — the follow-up list is built from **sources** (020 research R7). This module registers
 * the built-in `follow_up` source (completed visits whose follow-up was requested); a later feature adds its own
 * rows (021: `recall`) with `registerFollowUpSource`, without editing this module.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

/** `own` = spec §20 qualifier (a): only the rows whose provider is the caller. */
export type Scope = 'all' | 'own';

/** One row of the list (data-model *Response shapes*). It carries no visit content; `id` is only the row key. */
export interface FollowUpRow {
  /** `follow_up` for the built-in source; 021 adds `recall`. */
  kind: string;
  id: string;
  /** `YYYY-MM-DD`, or `null` when the follow-up was requested without a date. */
  follow_up_date: string | null;
  follow_up_notes: string | null;
  overdue: boolean;
  patient: {
    id: string;
    patient_number: string;
    first_name: string;
    last_name: string;
    first_name_ar: string | null;
    last_name_ar: string | null;
    phone: string;
  };
  provider: { id: string; first_name: string; last_name: string };
  booking: { appointment_id: string; date: string; start_time: string } | null;
}

/** What a source is asked for: the service filters `not_booked`, sorts and paginates the merged rows itself. */
export interface FollowUpSourceQuery {
  /** Only this provider's rows (already replaced by the caller for an own-scope actor). */
  provider_id?: string;
  /** Include rows more than 12 months past their date. */
  older: boolean;
  /** The organisation's calendar day, `YYYY-MM-DD` — "overdue" and "booked from today" are measured from it. */
  today: string;
}

export interface FollowUpSource {
  kind: string;
  load(query: FollowUpSourceQuery, actor: Actor, scope: Scope): Promise<FollowUpRow[]>;
}

const sources: FollowUpSource[] = [];

/** Adds (or replaces, by `kind`) a source of rows. Returns a function that removes it again. */
export const registerFollowUpSource = (source: FollowUpSource): (() => void) => {
  const existing = sources.findIndex((s) => s.kind === source.kind);
  if (existing >= 0) sources.splice(existing, 1, source);
  else sources.push(source);
  return () => {
    const index = sources.indexOf(source);
    if (index >= 0) sources.splice(index, 1);
  };
};

export const followUpSources = (): readonly FollowUpSource[] => sources;
