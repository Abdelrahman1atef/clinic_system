/**
 * Spec §9 rule 19 (v1.15) — the follow-up list is built from **sources** (020 research R7). This module registers
 * the built-in `follow_up` source (completed visits whose follow-up was requested); a later feature adds its own
 * rows (021: `recall`) with `registerFollowUpSource`, without editing this module.
 */

import { isoDate, parseDate } from '../../shared/time';
import * as repo from './follow-up.repository';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

/** `own` = spec §20 qualifier (a): only the rows whose provider is the caller. */
export type Scope = 'all' | 'own';

/** One row of the list (data-model *Response shapes*). It carries no visit content; `id` is only the row key. */
export interface FollowUpRow {
  /** 047 (MVP v1.45 §6 rule 35): the branch of the row's visit, when it has one (the list is limited to the member's branches). */
  branch_id?: string;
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

// ---- the built-in source: completed visits whose follow-up was requested (research R7) ----------------------

const pairKey = (patientId: string, providerId: string) => `${patientId}:${providerId}`;

/** Rows dated before this day leave the default list (spec clarification 3): twelve months before today. */
const twelveMonthsBefore = (today: string): Date => {
  const day = parseDate(today);
  day.setUTCFullYear(day.getUTCFullYear() - 1);
  return day;
};

/**
 * The rows of some candidate visits (`today` = the organisation's day): a follow-up already *done* — a later completed
 * visit of the same patient with the same provider — is dropped; each row carries its *booking*, the earliest scheduled
 * or confirmed appointment of the pair from `today` on (`null` = not booked). Shared by the list and the 023 *Follow-up
 * due* message (`dueFollowUps`), so both read "booked" the same way.
 */
export const rowsOf = async (organization_id: string, candidates: repo.CandidateRow[], today: string): Promise<FollowUpRow[]> => {
  if (candidates.length === 0) return [];

  const patientIds = [...new Set(candidates.map((c) => c.patient_id))];
  const providerIds = [...new Set(candidates.map((c) => c.provider_id))];
  const [completed, upcoming] = await Promise.all([
    repo.findCompletedVisits(organization_id, patientIds, providerIds),
    repo.findUpcomingAppointments(organization_id, patientIds, providerIds, parseDate(today)),
  ]);

  // Done: a later completed visit of the same patient with the same provider.
  const latestCompleted = new Map<string, number>();
  for (const visit of completed) {
    const key = pairKey(visit.patient_id, visit.provider_id);
    latestCompleted.set(key, Math.max(latestCompleted.get(key) ?? 0, visit.start_time.getTime()));
  }
  // Booked: the earliest scheduled or confirmed appointment of the pair, today or later (the query is ordered).
  const firstBooking = new Map<string, FollowUpRow['booking']>();
  for (const appointment of upcoming) {
    const key = pairKey(appointment.patient_id, appointment.provider_id);
    if (!firstBooking.has(key)) firstBooking.set(key, { appointment_id: appointment.id, date: isoDate(appointment.date), start_time: appointment.start_time });
  }

  return candidates
    .filter((c) => (latestCompleted.get(pairKey(c.patient_id, c.provider_id)) ?? 0) <= c.start_time.getTime())
    .map((c) => {
      const date = c.follow_up_date ? isoDate(c.follow_up_date) : null;
      return {
        kind: 'follow_up',
        id: c.id,
        branch_id: c.branch_id,
        follow_up_date: date,
        follow_up_notes: c.follow_up_notes,
        overdue: date !== null && date < today,
        patient: c.patient,
        provider: c.provider,
        booking: firstBooking.get(pairKey(c.patient_id, c.provider_id)) ?? null,
      };
    });
};

export const followUpSource: FollowUpSource = {
  kind: 'follow_up',
  async load(query, actor, scope) {
    const candidates = await repo.findCandidates({
      organization_id: actor.organization_id,
      provider_id: scope === 'own' ? actor.id : query.provider_id,
      notBefore: query.older ? undefined : twelveMonthsBefore(query.today),
    });
    return rowsOf(actor.organization_id, candidates, query.today);
  },
};

registerFollowUpSource(followUpSource);
