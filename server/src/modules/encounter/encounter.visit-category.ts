/**
 * 021 research R35 (MVP v1.16 §9 rule 23, §8 rules 18–20): the visit category outside the visit itself —
 * - `GET /appointments/visit-category` (mounted in `app.ts` before the appointments router) for the booking dialog and
 *   the pre-visit box: the rule's answer for a patient, a provider and a day;
 * - the Today board's `visit_category` and `follow_ups_since_consultation` card fields (module import = registration):
 *   the category fixed on the card's visit once it has started, else the rule's answer for the card's day.
 * The appointment module imports nothing from here.
 */
import { notFound } from '../../shared/errors';
import { addDays, nowInZone, parseDate } from '../../shared/time';
import { visitCategoryFor, type VisitCategory } from '../../shared/visit-category';
import { consultationFee } from '../../shared/billing-math';
import { registerTodayCardField, type TodayAppointmentRef } from '../appointment/appointment.today';
import * as repo from './encounter.repository';
import { categorySettings, type Actor, type Scope } from './encounter.service';
import { fromUnits, toUnits } from '../../shared/currency-context';

export interface VisitCategoryQuery {
  patient_id: string;
  provider_id: string;
  /** `YYYY-MM-DD`; the organisation's today when omitted. */
  date?: string;
}

/**
 * `GET /appointments/visit-category` — Appointments Read with its scope (§20 v1.16 note): an own-scope reader (a
 * doctor) asks about their own visits; another provider reads as unknown (404, never 403 — research R4).
 */
export const visitCategoryOf = async (q: VisitCategoryQuery, actor: Actor, scope: Scope) => {
  if (scope === 'own' && q.provider_id !== actor.id) throw notFound('errors.provider_not_found');
  const [patient, provider, settings] = await Promise.all([
    repo.findPatient(q.patient_id, actor.organization_id),
    repo.findProvider(q.provider_id, actor.organization_id),
    categorySettings(actor.organization_id),
  ]);
  if (!patient) throw notFound('errors.patient_not_found');
  if (!provider?.is_provider) throw notFound('errors.provider_not_found');

  const day = q.date ?? nowInZone(settings.timezone).date;
  // Every visit up to the day (the last follow-up date may be older than the window); the rule trims by time zone.
  const history = await repo.findVisitHistory({
    organization_id: actor.organization_id,
    patient_ids: [q.patient_id],
    provider_ids: [q.provider_id],
    until: parseDate(addDays(day, 2)),
  });
  const answer = visitCategoryFor({
    provider_id: q.provider_id,
    day,
    timeZone: settings.timezone,
    windowDays: settings.follow_up_window_days,
    encounters: history,
    // 052 (MVP v1.50 §9 rule 23): the allowance used up makes the visit a new consultation (its fee, a new window).
    freeFollowUps: settings.free_follow_ups,
  });
  // 037 (MVP v1.33 §8 rule 21): the fee of that category (§12 rule 14) — the walk-in dialog offers to collect it when above 0.
  const fees = await repo.findConsultationFees(q.provider_id, actor.organization_id);
  const units = (v: { toString(): string } | null | undefined) => (v === null || v === undefined ? null : toUnits(v.toString()));
  const fee = consultationFee({
    provider: { new_consultation_fee: units(fees.provider?.new_consultation_fee), follow_up_fee: units(fees.provider?.follow_up_fee) },
    category: answer.category,
    settings: { default_new_consultation_fee: units(fees.organization?.default_new_consultation_fee), default_follow_up_fee: units(fees.organization?.default_follow_up_fee) },
  });
  return {
    ...answer,
    window_days: settings.follow_up_window_days,
    // 052 (v1.50): the clinic's free follow-ups in the window (`null` = no limit).
    free_follow_ups: settings.free_follow_ups,
    // 049 (MVP v1.47 §5 SR2): `null` = not set — the walk-in dialog says so (with the link) instead of offering *Check in*.
    consultation_fee: fee === null ? null : fromUnits(fee),
    // 039 (MVP v1.35 §8 rule 22): with a fee above 0 the walk-in's payment is then not optional (the check-in waits at the desk).
    checkin_payment_required: fees.organization?.checkin_payment_required ?? false,
  };
};

// ---- Today board card fields ----------------------------------------------------------------------------------

interface BoardCategory {
  visit_category: VisitCategory;
  follow_ups_since_consultation: number;
}

const loadBoardCategories = async (refs: TodayAppointmentRef[], actor: Actor) => {
  const settings = await categorySettings(actor.organization_id);
  const days = refs.map((r) => r.date).sort();
  const started = refs.flatMap((r) => (r.encounter_id ? [r.encounter_id] : []));
  const [history, fixed] = await Promise.all([
    repo.findVisitHistory({
      organization_id: actor.organization_id,
      patient_ids: [...new Set(refs.map((r) => r.patient_id))],
      provider_ids: [...new Set(refs.map((r) => r.provider_id))],
      // An organisation's day lies within a day either side of the same UTC day; the rule trims the rest.
      from: parseDate(addDays(days[0], -(settings.follow_up_window_days + 1))),
      until: parseDate(addDays(days[days.length - 1], 2)),
    }),
    started.length > 0 ? repo.findVisitCategories(started) : Promise.resolve([]),
  ]);

  const byPatient = new Map<string, repo.VisitHistoryRow[]>();
  for (const row of history) byPatient.set(row.patient_id, [...(byPatient.get(row.patient_id) ?? []), row]);
  const fixedById = new Map(fixed.map((e) => [e.id, e.visit_category]));

  const values = new Map<string, BoardCategory>();
  for (const ref of refs) {
    const rule = visitCategoryFor({
      provider_id: ref.provider_id,
      day: ref.date,
      timeZone: settings.timezone,
      windowDays: settings.follow_up_window_days,
      encounters: byPatient.get(ref.patient_id) ?? [],
      excludeEncounterId: ref.encounter_id,
      freeFollowUps: settings.free_follow_ups,
    });
    const category = (ref.encounter_id ? fixedById.get(ref.encounter_id) : undefined) ?? rule.category;
    values.set(ref.id, { visit_category: category, follow_ups_since_consultation: category === 'follow_up' ? rule.follow_ups_since : 0 });
  }
  return values;
};

/** Both card fields come from one lookup per board: the board hands every field the same list of appointments. */
const perBoard = new WeakMap<TodayAppointmentRef[], Promise<Map<string, BoardCategory>>>();

/** 037: also read by billing's `consultation_fee` card field (the fee follows the card's category), from the same one lookup. */
export const boardCategories = (refs: TodayAppointmentRef[], actor: Actor) => {
  let pending = perBoard.get(refs);
  if (!pending) {
    pending = loadBoardCategories(refs, actor);
    perBoard.set(refs, pending);
  }
  return pending;
};

const cardField = <K extends keyof BoardCategory>(key: K) => async (refs: TodayAppointmentRef[], actor: Actor) =>
  new Map<string, unknown>([...(await boardCategories(refs, actor))].map(([id, value]) => [id, value[key]]));

registerTodayCardField({ key: 'visit_category', fallback: null, load: cardField('visit_category') });
registerTodayCardField({ key: 'follow_ups_since_consultation', fallback: 0, load: cardField('follow_ups_since_consultation') });
