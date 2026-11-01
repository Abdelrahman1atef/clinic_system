/**
 * 056 (MVP v1.56 §11 rules 17–19, owner decisions 2026-10-30 #4, #7, #10): treatment sessions of a plan — the doctor's estimate of how
 * many visits it needs, and the plan's sessions, which are computed from its linked visits and appointments (nothing stored, no record
 * for the doctor to fill in). A plan's session list never changes its prices, status or completion (cost → 057 / 058).
 * Registers the plan lookup of the session seam on import (`treatment-plan.hooks.ts` loads this file).
 */
import { conflict, notFound, validationError } from '../../shared/errors';
import { registerSessionLabelLookup, registerSessionPlanLookup, SESSION_PLAN_STATUSES } from '../../shared/session-plan';
import { invalidateAvailability } from '../../shared/cache';
import { isoDate } from '../../shared/time';
import { registerTodayCardField, type TodayAppointmentRef } from '../appointment/appointment.today';
import * as repo from './treatment-plan.sessions.repository';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

registerSessionPlanLookup(async (id, organization_id) => {
  const plan = await repo.findPlanRef(id, organization_id);
  return plan ? { id: plan.id, plan_number: plan.plan_number, status: plan.status, patient_id: plan.patient_id } : null;
});

export const EXPECTED_SESSIONS = { min: 1, max: 50 } as const;

// ---- the estimate -------------------------------------------------------------------------------------------------

/**
 * `PUT /treatment-plans/:id/sessions` (Treatment Plans Write): sets or clears the estimate. Raising it on an Accepted / In-progress plan
 * needs a reason (3–300 characters); setting it before acceptance, lowering it or clearing it needs none. The latest reason, who and
 * when are stored on the plan; the audit entry of the update carries before / after (owner decision #7). Prices and status never change.
 */
export const setExpectedSessions = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const plan = await repo.findPlanRef(id, actor.organization_id);
  if (!plan) throw notFound('errors.treatment_plan_not_found');
  if (plan.status === 'completed' || plan.status === 'cancelled') throw conflict('errors.plan_not_open_for_sessions');

  const next = body.expected_session_count === null || body.expected_session_count === undefined ? null : Number(body.expected_session_count);
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
  const raising = next !== null && plan.expected_session_count !== null && next > plan.expected_session_count;
  const open = (SESSION_PLAN_STATUSES as readonly string[]).includes(plan.status);
  if (raising && open && !reason) {
    throw validationError([{ field: 'reason', key: 'treatment_plan.session_reason_required' }]);
  }
  await repo.updateSessionCount(id, {
    expected_session_count: next,
    session_count_reason: reason,
    session_count_changed_at: new Date(),
    session_count_changed_by: actor.id,
  });
  // The appointment read carries "Session k of N": the branch's cached day list must not show the old N (the acting branch only - a plan
  // booked in another branch refreshes within the cache's 60 s).
  await invalidateAvailability(actor.organization_id, actor.branch_id);
  return sessionsOfPlan(id, actor.organization_id);
};

// ---- the sessions list ---------------------------------------------------------------------------------------------

export type SessionState = 'booked' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';

export interface PlanSession {
  /** 1…n among the live sessions (visits first, then booked ones); `null` for a cancelled or no-show appointment (greyed). */
  number: number | null;
  state: SessionState;
  appointment: { id: string; date: string; start_time: string } | null;
  encounter: { id: string; encounter_number: string; status: string } | null;
  provider: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
  procedures: { id: string; name: string; tooth_number: number | null; status: string }[];
}

const dateText = (value: Date) => isoDate(value);

/**
 * FR-003: the live visits of the plan by date and start (numbered 1…n), then its appointments that have not arrived (booked, numbered
 * after them), then — greyed, unnumbered — its cancelled and no-show appointments. A moved appointment keeps its link and shows its new date.
 */
export const buildSessions = (plan_id: string, rows: repo.SessionRows): PlanSession[] => {
  const visits = rows.encounters.filter((e) => e.treatment_plan_id === plan_id);
  const covered = new Set(visits.flatMap((e) => (e.appointment_id ? [e.appointment_id] : [])));
  const mine = rows.appointments.filter((a) => a.treatment_plan_id === plan_id && !covered.has(a.id));
  const booked = mine.filter((a) => a.status !== 'cancelled' && a.status !== 'no_show');
  const lost = mine.filter((a) => a.status === 'cancelled' || a.status === 'no_show');
  const list: PlanSession[] = [];
  visits.forEach((e, i) =>
    list.push({
      number: i + 1,
      state: e.status === 'completed' ? 'completed' : 'in_progress',
      appointment: null,
      encounter: { id: e.id, encounter_number: e.encounter_number, status: e.status },
      provider: e.provider,
      procedures: e.procedures.filter((p) => p.treatment_plan_id === plan_id).map((p) => ({ id: p.id, name: p.name, tooth_number: p.tooth_number, status: p.status })),
    })
  );
  booked.forEach((a, i) =>
    list.push({ number: visits.length + i + 1, state: 'booked', appointment: { id: a.id, date: dateText(a.date), start_time: a.start_time }, encounter: null, provider: a.provider, procedures: [] })
  );
  lost.forEach((a) =>
    list.push({ number: null, state: a.status === 'cancelled' ? 'cancelled' : 'no_show', appointment: { id: a.id, date: dateText(a.date), start_time: a.start_time }, encounter: null, provider: a.provider, procedures: [] })
  );
  return list;
};

/** "Session k of N": N = the estimate, raised to the live count when more sessions exist; `null` while the plan is not estimated. */
export const sessionTotal = (expected: number | null, sessions: PlanSession[]) => {
  if (expected === null) return null;
  return Math.max(expected, sessions.filter((s) => s.number !== null).length);
};

/** The plan's estimate, its latest reason and its sessions (`GET /treatment-plans/:id`, and the answer of the estimate's save). */
export const sessionsOfPlan = async (id: string, organization_id: string) => {
  const plan = await repo.findPlanRef(id, organization_id);
  if (!plan) throw notFound('errors.treatment_plan_not_found');
  const rows = await repo.findSessionRows([id], organization_id);
  const sessions = buildSessions(id, rows);
  return {
    plan_id: id,
    expected_session_count: plan.expected_session_count,
    // Owner walk 2026-10-31 (D7): also in the answer so the update's audit entry (before / after of the answer's fields) carries the reason.
    session_count_reason: plan.session_count_reason,
    sessions,
    sessions_total: sessionTotal(plan.expected_session_count, sessions),
    sessions_done: sessions.filter((s) => s.state === 'completed').length,
    sessions_booked: sessions.filter((s) => s.state === 'booked').length,
  };
};

// ---- cards ----------------------------------------------------------------------------------------------------------

export interface PlanSessionLabel {
  plan_id: string;
  plan_number: string;
  /** The session's place among the plan's live sessions (`null` when it is greyed). */
  number: number | null;
  /** `null` = the plan was never estimated. */
  of: number | null;
}

/** The label of each visit and appointment of these plans (one lookup for a whole board): by appointment id and by visit id. */
export const sessionLabels = async (plan_ids: string[], organization_id: string) => {
  const byAppointment = new Map<string, PlanSessionLabel>();
  const byEncounter = new Map<string, PlanSessionLabel>();
  if (plan_ids.length === 0) return { byAppointment, byEncounter };
  const [plans, rows] = await Promise.all([repo.findPlanNumbers(plan_ids), repo.findSessionRows(plan_ids, organization_id)]);
  for (const plan of plans) {
    const sessions = buildSessions(plan.id, rows);
    const of = sessionTotal(plan.expected_session_count, sessions);
    for (const s of sessions) {
      const label = { plan_id: plan.id, plan_number: plan.plan_number, number: s.number, of };
      if (s.appointment) byAppointment.set(s.appointment.id, label);
      if (s.encounter) byEncounter.set(s.encounter.id, label);
    }
  }
  // A visit's own appointment shows the visit's number.
  for (const e of rows.encounters) {
    const label = byEncounter.get(e.id);
    if (label && e.appointment_id) byAppointment.set(e.appointment_id, label);
  }
  return { byAppointment, byEncounter };
};

// Walk 2026-11-01 (W1): the appointment read carries the label too (the dialog opened from the calendar).
registerSessionLabelLookup(async (plan_ids, organization_id) => (await sessionLabels(plan_ids, organization_id)).byAppointment);

/** FR-002: recording a procedure of a plan makes that plan the visit's, when it has none yet. */
export const linkVisitToPlan = (encounter_id: string, plan_id: string) => repo.linkEncounterIfUnset(encounter_id, plan_id);

// ---- the Today board's card field -----------------------------------------------------------------------------------

/** `plan_session` on every board card that is a session of a plan (one lookup per board), `null` for every other card. */
registerTodayCardField({
  key: 'plan_session',
  fallback: null,
  load: async (refs: TodayAppointmentRef[], actor) => {
    const planned = await repo.findAppointmentPlans(refs.map((r) => r.id));
    const ids = [...new Set(planned.flatMap((a) => (a.treatment_plan_id ? [a.treatment_plan_id] : [])))];
    const { byAppointment } = await sessionLabels(ids, actor.organization_id);
    return new Map<string, unknown>(planned.map((a) => [a.id, byAppointment.get(a.id) ?? null]));
  },
});
