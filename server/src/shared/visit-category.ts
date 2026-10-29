/**
 * MVP v1.16 §9 rules 23–24 (021 research R35, FR-123, FR-125, FR-127): the visit category as a pure function. For a
 * patient, a provider and a day, the category is `follow_up` when the patient has a completed `new_consultation` visit
 * with that provider no more than `windowDays` days before the day (inclusive, days counted in the organisation's
 * time zone) whose case was not closed — by that visit or a later visit of the provider; otherwise `new_consultation`.
 * Cancelled visits never count, and visits after the day are not looked at.
 *
 * "Follow-ups since the consultation" counts the provider's completed `follow_up` visits after the anchoring
 * consultation; the last follow-up date is the one the provider set on their last visit (when it asked for one).
 *
 * 052 (MVP v1.50 §9 rule 23, *Allowance*): with `Organization.free_follow_ups` set, once the anchoring consultation has that
 * many completed follow-ups of the provider **without a completed service** after it, the next visit is a new consultation
 * (it anchors the next window once completed). Treatment sessions (a follow-up with a service) never use the allowance;
 * in-progress and cancelled visits are not counted. `null` (or absent) = no limit — the rule as it was before v1.50.
 *
 * The encounter service fixes the answer on a visit when it is created (never recomputed); the booking dialog, the
 * pre-visit box and the Today board read it for a day. Reference cases: `tests/fixtures/visit-category-reference.json`.
 */
import { daysBetween, dateInZone, isoDate } from './time';

export const VISIT_CATEGORIES = ['new_consultation', 'follow_up'] as const;
export type VisitCategory = (typeof VISIT_CATEGORIES)[number];

/** One visit of the patient, as the rule reads it (any provider; the rule keeps the one asked about). */
export interface VisitHistoryEntry {
  id: string;
  provider_id: string;
  /** The visit's start — an instant. */
  start_time: Date | string;
  status: 'in_progress' | 'completed' | 'cancelled';
  visit_category: VisitCategory;
  case_closed: boolean;
  follow_up_needed: boolean;
  /** `YYYY-MM-DD` (or the UTC-midnight Date of a DATE column). */
  follow_up_date: Date | string | null;
  /** 052 (v1.50): the visit has at least one completed service — such a follow-up does not use the allowance (absent = none). */
  has_procedures?: boolean;
}

export interface VisitCategoryInput {
  provider_id: string;
  /** `YYYY-MM-DD` in the organisation's time zone. */
  day: string;
  /** The organisation's IANA time zone. */
  timeZone: string;
  /** `Organization.follow_up_window_days` (1–365). */
  windowDays: number;
  encounters: readonly VisitHistoryEntry[];
  /** A visit left out of the history — a Today card's own visit once it has started. */
  excludeEncounterId?: string | null;
  /** 052 (v1.50): `Organization.free_follow_ups` (1–20) — `null` / absent = no limit. */
  freeFollowUps?: number | null;
}

export interface VisitCategoryResult {
  category: VisitCategory;
  /** The consultation that makes this a follow-up (`null` for a new consultation). */
  anchor: { encounter_id: string; date: string } | null;
  /** Completed follow-ups with the provider since the anchoring consultation (0 for a new consultation). */
  follow_ups_since: number;
  /** The follow-up date set on the provider's last visit, `null` when that visit asked for none. */
  last_follow_up_date: string | null;
}

const instant = (value: Date | string) => (value instanceof Date ? value : new Date(value));

const dayOnly = (value: Date | string | null) => (value === null ? null : value instanceof Date ? isoDate(value) : value.slice(0, 10));

export const visitCategoryFor = (input: VisitCategoryInput): VisitCategoryResult => {
  const dated = input.encounters
    .filter((e) => e.provider_id === input.provider_id && e.status !== 'cancelled' && e.id !== input.excludeEncounterId)
    .map((e) => ({ entry: e, at: instant(e.start_time).getTime(), date: dateInZone(instant(e.start_time), input.timeZone) }))
    .filter((e) => e.date <= input.day)
    .sort((a, b) => a.at - b.at || a.entry.id.localeCompare(b.entry.id));

  const last = dated.at(-1)?.entry;
  const last_follow_up_date = last?.follow_up_needed ? dayOnly(last.follow_up_date) : null;
  const none: VisitCategoryResult = { category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date };

  let anchorAt = -1;
  for (let i = dated.length - 1; i >= 0; i -= 1) {
    const { entry } = dated[i];
    if (entry.status === 'completed' && entry.visit_category === 'new_consultation') {
      anchorAt = i;
      break;
    }
  }
  if (anchorAt < 0) return none;

  const anchor = dated[anchorAt];
  if (daysBetween(anchor.date, input.day) > input.windowDays) return none;
  // Rule 24: a case closed on the consultation or on any later visit of the provider ends the window.
  const since = dated.slice(anchorAt);
  if (since.some((e) => e.entry.case_closed)) return none;

  const followUps = since.slice(1).filter((e) => e.entry.status === 'completed' && e.entry.visit_category === 'follow_up');
  // 052 (v1.50 §9 rule 23): the allowance is used up by the completed review visits (no service done) — the next is paid.
  const reviews = followUps.filter((e) => !e.entry.has_procedures).length;
  if (input.freeFollowUps !== null && input.freeFollowUps !== undefined && reviews >= input.freeFollowUps) return none;

  return {
    category: 'follow_up',
    anchor: { encounter_id: anchor.entry.id, date: anchor.date },
    follow_ups_since: followUps.length,
    last_follow_up_date,
  };
};
