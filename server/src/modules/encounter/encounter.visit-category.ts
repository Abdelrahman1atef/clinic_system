/**
 * 021 research R35 (MVP v1.16 §9 rule 23, §8 rules 18–20): the visit category outside the visit itself —
 * - `GET /appointments/visit-category` (mounted in `app.ts` before the appointments router) for the booking dialog and
 *   the pre-visit box: the rule's answer for a patient, a provider and a day;
 * - the Today board's `visit_category` and `follow_ups_since_consultation` card fields (module import = registration):
 *   the category fixed on the card's arrival once it arrived, else the rule's answer for the card's day.
 * The appointment module imports nothing from here.
 *
 * 054 (MVP v1.54 §9 rule 23): the rule reads ARRIVALS (`arrivalCategoryFor`) — the paid check-in anchors the window whether or
 * not the doctor opened the visit — and every answer carries `follow_up_basis` (why, which consultation, until when, how many used).
 */
import { notFound } from '../../shared/errors';
import { addDays, nowInZone } from '../../shared/time';
import { arrivalCategoryFor, type ArrivalCategoryResult, type VisitCategory } from '../../shared/visit-category';
import { consultationFee } from '../../shared/billing-math';
import { registerTodayCardField, type TodayAppointmentRef } from '../appointment/appointment.today';
import * as repo from './encounter.repository';
import * as arrivals from './encounter.arrival.repository';
import { toEntry } from './encounter.arrival';
import { categorySettings, type Actor, type Scope } from './encounter.service';
import { fromUnits, toUnits } from '../../shared/currency-context';

export interface VisitCategoryQuery {
  patient_id: string;
  provider_id: string;
  /** `YYYY-MM-DD`; the organisation's today when omitted. */
  date?: string;
}

/** The answer's `follow_up_basis` (FR-005) — the anchor's provider with the name in both languages. */
const basisOf = async (result: ArrivalCategoryResult, organization_id: string, extraUsed = 0) => {
  const anchor = result.basis.anchor;
  const provider = anchor ? await arrivals.findProviderNames(anchor.provider_id, organization_id) : null;
  return {
    reason: result.basis.reason,
    anchor: anchor
      ? {
          date: anchor.date,
          appointment_id: anchor.id,
          provider: provider
            ? {
                id: provider.id,
                name: `${provider.first_name} ${provider.last_name}`.trim(),
                name_ar: `${provider.first_name_ar ?? provider.first_name} ${provider.last_name_ar ?? provider.last_name}`.trim(),
              }
            : null,
        }
      : null,
    window_ends_on: result.basis.window_ends_on,
    used: result.basis.used + extraUsed,
    allowed: result.basis.allowed,
  };
};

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
  // Every arrival up to the day (the last follow-up date may be older than the window); the rule trims by the anchor's window.
  const history = await arrivals.findArrivalHistory({ organization_id: actor.organization_id, patient_ids: [q.patient_id], provider_ids: [q.provider_id], until: day });
  const answer = arrivalCategoryFor({
    provider_id: q.provider_id,
    day,
    windowDays: settings.follow_up_window_days,
    // 052 (MVP v1.50 §9 rule 23): the allowance used up makes the visit a new consultation (its fee, a new window).
    freeFollowUps: settings.free_follow_ups,
    entries: history.map(toEntry),
  });
  // 037 (MVP v1.33 §8 rule 21): the fee of that category (§12 rule 14) — the walk-in dialog offers to collect it when above 0.
  const fees = await repo.findConsultationFees(q.provider_id, actor.organization_id);
  const units = (v: { toString(): string } | null | undefined) => (v === null || v === undefined ? null : toUnits(v.toString()));
  // Owner decision 2026-12-29: a follow-up is priced by its number in the window, so the number the window will hand it is read
  // here - the same rows the arrival writes, so the dialog cannot quote a price the invoice will not charge.
  const follow_up_sequence = answer.category === 'follow_up' ? await arrivals.nextFollowUpSequence(q.patient_id, q.provider_id) : null;
  const fee = consultationFee({
    provider: { new_consultation_fee: units(fees.provider?.new_consultation_fee), follow_up_fee: units(fees.provider?.follow_up_fee) },
    category: answer.category,
    follow_up_sequence,
    settings: {
      default_new_consultation_fee: units(fees.organization?.default_new_consultation_fee),
      default_follow_up_fee: units(fees.organization?.default_follow_up_fee),
      follow_up_fees: (fees.organization?.follow_up_fees ?? []).map((f) => ({ sequence: f.sequence, amount: units(f.amount) })),
    },
  });
  return {
    category: answer.category,
    anchor: answer.basis.anchor && answer.category === 'follow_up' ? { appointment_id: answer.basis.anchor.id, date: answer.basis.anchor.date } : null,
    follow_ups_since: answer.follow_ups_since,
    last_follow_up_date: answer.last_follow_up_date,
    follow_up_basis: await basisOf(answer, actor.organization_id),
    window_days: settings.follow_up_window_days,
    // 052 (v1.50): the clinic's free follow-ups in the window (`null` = no limit).
    free_follow_ups: settings.free_follow_ups,
    // 049 (MVP v1.47 §5 SR2): `null` = not set — the walk-in dialog says so (with the link) instead of offering *Check in*.
    consultation_fee: fee === null ? null : fromUnits(fee),
    // 039 (MVP v1.35 §8 rule 22): with a fee above 0 the walk-in's payment is then not optional (the check-in waits at the desk).
    checkin_payment_required: fees.organization?.checkin_payment_required ?? false,
  };
};

/**
 * Owner decision 2026-12-29: the follow-up number an appointment is inside its window, for the sites that price a visit (`invoice`
 * rule 14). `null` = not a follow-up, or no open window - the clinic's single fee then prices it, exactly as before the ladder.
 */
export const followUpSequenceOfAppointment = (appointment_id: string): Promise<number | null> => arrivals.followUpSequenceOf(appointment_id);

// ---- Today board card fields ----------------------------------------------------------------------------------

interface BoardCategory {
  visit_category: VisitCategory;
  follow_ups_since_consultation: number;
  follow_up_basis: Awaited<ReturnType<typeof basisOf>>;
}

const loadBoardCategories = async (refs: TodayAppointmentRef[], actor: Actor) => {
  const settings = await categorySettings(actor.organization_id);
  const days = refs.map((r) => r.date).sort();
  const started = refs.flatMap((r) => (r.encounter_id ? [r.encounter_id] : []));
  const [history, fixed, planContext] = await Promise.all([
    arrivals.findArrivalHistory({
      organization_id: actor.organization_id,
      patient_ids: [...new Set(refs.map((r) => r.patient_id))],
      provider_ids: [...new Set(refs.map((r) => r.provider_id))],
      // A window may be as long as 365 days (snapshotted on its anchor) — the rule trims the rest.
      from: addDays(days[0], -366),
      until: days[days.length - 1],
    }),
    started.length > 0 ? repo.findVisitCategories(started) : Promise.resolve([]),
    arrivals.findPlanContext(actor.organization_id, refs.map((r) => r.id), [...new Set(refs.map((r) => r.patient_id))]),
  ]);

  const byPatient = new Map<string, arrivals.ArrivalRow[]>();
  for (const row of history) byPatient.set(row.patient_id, [...(byPatient.get(row.patient_id) ?? []), row]);
  const fixedById = new Map(fixed.map((e) => [e.id, e.visit_category]));

  const values = new Map<string, BoardCategory>();
  for (const ref of refs) {
    const mine = byPatient.get(ref.patient_id) ?? [];
    const rule = arrivalCategoryFor({
      provider_id: ref.provider_id,
      day: ref.date,
      windowDays: settings.follow_up_window_days,
      freeFollowUps: settings.free_follow_ups,
      entries: mine.map(toEntry),
      excludeId: ref.id,
    });
    // An arrived card shows what was fixed at its arrival; an old visit without that shows the visit's own; else the rule's answer.
    const stamped = mine.find((row) => row.id === ref.id)?.category;
    // Before the arrival (D6) the card predicts what the arrival will decide: a session of the plan it is booked for, or pending the doctor's call.
    const predicted: VisitCategory | undefined = planContext.linkedToOpenPlan.has(ref.id)
      ? 'treatment_session'
      : planContext.unlinked.has(ref.id) && planContext.patientsWithOpenPlan.has(ref.patient_id) ? 'pending_classification' : undefined;
    const category = stamped ?? (ref.encounter_id ? fixedById.get(ref.encounter_id) : undefined) ?? predicted ?? rule.category;
    values.set(ref.id, {
      visit_category: category,
      follow_ups_since_consultation: category === 'follow_up' ? rule.follow_ups_since : 0,
      // An arrived follow-up has used its own place of the allowance — the answer for "before it" counts one less.
      follow_up_basis: await basisOf(rule, actor.organization_id, stamped === 'follow_up' && rule.category === 'follow_up' ? 1 : 0),
    });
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
registerTodayCardField({ key: 'follow_up_basis', fallback: null, load: cardField('follow_up_basis') });
