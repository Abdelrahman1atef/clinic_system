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

export const VISIT_CATEGORIES = ['new_consultation', 'follow_up', 'treatment_session', 'pending_classification'] as const;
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

// ---- 054 (MVP v1.54 §9 rule 23): the rule over ARRIVALS --------------------------------------------------------------

/**
 * One arrival of the patient (an appointment that reached Awaiting payment, Checked-in, In-progress or Completed — a walk-in
 * too), with the category fixed at it. The rule keeps the entries of the provider asked about.
 */
export interface ArrivalEntry {
  /** The appointment's id (a legacy visit without an appointment: the visit's id). */
  id: string;
  provider_id: string;
  /** `YYYY-MM-DD` — the day of the arrival in the organisation's time zone. */
  day: string;
  /** Orders arrivals of one day (the check-in instant). */
  at: Date | string;
  category: VisitCategory;
  /** The arrival's visit has a completed service — a treatment session (D5) never uses the allowance. */
  has_procedures: boolean;
  /** The provider closed the case on this arrival's visit (§9 rule 24). */
  case_closed: boolean;
  /** On a new consultation: the policy of its day (FU-005). `null` window = not snapshotted (use the clinic's). */
  window_days_snapshot: number | null;
  /** `null` = no limit — read only together with a window snapshot. */
  free_follow_ups_snapshot: number | null;
  follow_up_needed?: boolean;
  follow_up_date?: Date | string | null;
}

export const FOLLOW_UP_REASONS = ['first_visit', 'in_window', 'allowance_used', 'window_passed', 'case_closed'] as const;
export type FollowUpReason = (typeof FOLLOW_UP_REASONS)[number];

export interface ArrivalCategoryInput {
  provider_id: string;
  /** `YYYY-MM-DD` of the arrival, in the organisation's time zone. */
  day: string;
  /** The clinic's current window / allowance — read only for an anchor made before its policy was snapshotted. */
  windowDays: number;
  freeFollowUps: number | null;
  entries: readonly ArrivalEntry[];
  /** The arrival being decided (an appointment already holding a stale stamp) is left out. */
  excludeId?: string | null;
}

export interface ArrivalCategoryResult {
  category: VisitCategory;
  basis: {
    reason: FollowUpReason;
    /** The consultation that anchors (or anchored) the window — `null` when there was none. */
    anchor: { id: string; date: string; provider_id: string } | null;
    window_ends_on: string | null;
    /** Follow-ups that used the allowance since the anchor / the count allowed (`null` = no limit). */
    used: number;
    allowed: number | null;
  };
  /** Follow-up arrivals with the provider since the anchor, treatment sessions included (the Today card's counter). */
  follow_ups_since: number;
  last_follow_up_date: string | null;
  /** The policy a new-consultation arrival stores (FU-005) — the clinic's now. */
  policy: { window_days: number; free_follow_ups: number | null };
}

const addDaysIso = (day: string, n: number) => isoDate(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000));

export const arrivalCategoryFor = (input: ArrivalCategoryInput): ArrivalCategoryResult => {
  const dated = input.entries
    .filter((e) => e.provider_id === input.provider_id && e.id !== input.excludeId && e.day <= input.day)
    .sort((a, b) => a.day.localeCompare(b.day) || instant(a.at).getTime() - instant(b.at).getTime() || a.id.localeCompare(b.id));
  const policy = { window_days: input.windowDays, free_follow_ups: input.freeFollowUps };
  const last = dated.at(-1);
  const last_follow_up_date = last?.follow_up_needed ? dayOnly(last.follow_up_date ?? null) : null;
  const newOnes = (reason: FollowUpReason, anchor: ArrivalEntry | null, extra: Partial<ArrivalCategoryResult['basis']> = {}): ArrivalCategoryResult => ({
    category: 'new_consultation',
    basis: { reason, anchor: anchor ? { id: anchor.id, date: anchor.day, provider_id: anchor.provider_id } : null, window_ends_on: null, used: 0, allowed: null, ...extra },
    follow_ups_since: 0,
    last_follow_up_date,
    policy,
  });

  let anchorAt = -1;
  for (let i = dated.length - 1; i >= 0; i -= 1) {
    if (dated[i].category === 'new_consultation') {
      anchorAt = i;
      break;
    }
  }
  if (anchorAt < 0) return newOnes('first_visit', null);

  const anchor = dated[anchorAt];
  const snapshotted = anchor.window_days_snapshot !== null;
  const windowDays = snapshotted ? (anchor.window_days_snapshot as number) : input.windowDays;
  const allowed = snapshotted ? anchor.free_follow_ups_snapshot : input.freeFollowUps;
  const window_ends_on = addDaysIso(anchor.day, windowDays);
  const since = dated.slice(anchorAt);
  const followUps = since.slice(1).filter((e) => e.category === 'follow_up');
  const used = followUps.filter((e) => !e.has_procedures).length;

  if (daysBetween(anchor.day, input.day) > windowDays) return newOnes('window_passed', anchor, { window_ends_on, used, allowed });
  // Rule 24: a case closed on the consultation or on any later arrival of the provider ends the window.
  if (since.some((e) => e.case_closed)) return newOnes('case_closed', anchor, { window_ends_on, used, allowed });
  if (allowed !== null && used >= allowed) return newOnes('allowance_used', anchor, { window_ends_on, used, allowed });

  return {
    category: 'follow_up',
    basis: { reason: 'in_window', anchor: { id: anchor.id, date: anchor.day, provider_id: anchor.provider_id }, window_ends_on, used, allowed },
    follow_ups_since: followUps.length,
    last_follow_up_date,
    policy,
  };
};
