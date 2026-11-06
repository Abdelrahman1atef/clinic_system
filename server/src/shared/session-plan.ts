/**
 * 056 (MVP v1.56 §8, §9, §11): a seam between an appointment's / visit's plan link and the treatment-plan module — whether a plan may
 * hold a session for a patient — without the appointment and encounter modules importing treatment plans (the dependency goes the other
 * way, through the clinical hooks). The treatment-plan module registers the check on import (`treatment-plan.sessions.ts`); with nothing
 * registered (a command-line tool that loads no plans) a link is refused, never silently accepted.
 *
 * The lookup is organisation-level, with no read-scope check: a doctor may hold a session of another doctor's plan (a referral, FR-002).
 */
import { badRequest, notFound } from './errors';

/** Plans that accept sessions (spec FR-002): Accepted or In progress. */
export const SESSION_PLAN_STATUSES = ['accepted', 'in_progress'] as const;

export interface SessionPlanRef {
  id: string;
  plan_number: string;
  status: string;
  patient_id: string;
}

export type SessionPlanLookup = (plan_id: string, organization_id: string) => Promise<SessionPlanRef | null>;

let lookup: SessionPlanLookup | null = null;

export const registerSessionPlanLookup = (next: SessionPlanLookup) => {
  lookup = next;
};

/** The plan, or `null` when it is not the organisation's (or nothing is registered). */
export const sessionPlanOf = (plan_id: string, organization_id: string): Promise<SessionPlanRef | null> => (lookup ? lookup(plan_id, organization_id) : Promise.resolve(null));

/** The session label of an appointment of a plan, as the Today board and the appointment read show it (`plan_session`). */
export interface SessionLabel {
  plan_id: string;
  plan_number: string;
  number: number | null;
  of: number | null;
}

export type SessionLabelLookup = (plan_ids: string[], organization_id: string) => Promise<Map<string, SessionLabel>>;

let labelLookup: SessionLabelLookup | null = null;

export const registerSessionLabelLookup = (next: SessionLabelLookup) => {
  labelLookup = next;
};

/**
 * Walk 2026-11-01 (W1): the label of each of these appointments (by appointment id) - the appointment read carries it so the dialog
 * opened from the calendar reads like the Today card. Nothing registered = no labels.
 */
export const sessionLabelsOfAppointments = async (rows: { id: string; treatment_plan_id?: string | null }[], organization_id: string): Promise<Map<string, SessionLabel>> => {
  const plans = [...new Set(rows.flatMap((r) => (r.treatment_plan_id ? [r.treatment_plan_id] : [])))];
  return labelLookup && plans.length > 0 ? labelLookup(plans, organization_id) : new Map();
};

/**
 * The plan must exist in the organisation (404 `errors.treatment_plan_not_found`), belong to the patient (404 as well — another
 * patient's plan is not found) and be open for sessions (400 `errors.plan_not_open_for_sessions`).
 */
export const assertSessionPlan = async (plan_id: string, patient_id: string, organization_id: string, field = 'treatment_plan_id'): Promise<SessionPlanRef> => {
  const plan = await sessionPlanOf(plan_id, organization_id);
  if (!plan || plan.patient_id !== patient_id) throw notFound('errors.treatment_plan_not_found');
  if (!(SESSION_PLAN_STATUSES as readonly string[]).includes(plan.status)) {
    throw badRequest('errors.plan_not_open_for_sessions', [{ field, key: 'errors.plan_not_open_for_sessions' }]);
  }
  return plan;
};
