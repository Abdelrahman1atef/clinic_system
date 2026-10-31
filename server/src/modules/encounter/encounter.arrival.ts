/**
 * 054 (MVP v1.54 §9 rule 23): the encounter module's answer to the arrival seam — under the (organisation, patient, provider) lock
 * it reads the arrivals and fixes the category (and, for a new consultation, the clinic's policy of that day). Registered on import.
 */
import { registerArrivalCategory } from '../../shared/arrival-category';
import { arrivalCategoryFor, type ArrivalEntry } from '../../shared/visit-category';
import * as arrivals from './encounter.arrival.repository';
import * as repo from './encounter.repository';

export const toEntry = (row: arrivals.ArrivalRow): ArrivalEntry => ({
  id: row.id,
  provider_id: row.provider_id,
  day: row.day,
  at: row.at,
  category: row.category,
  has_procedures: row.has_procedures,
  case_closed: row.case_closed,
  window_days_snapshot: row.window_days_snapshot,
  free_follow_ups_snapshot: row.free_follow_ups_snapshot,
  follow_up_needed: row.follow_up_needed,
  follow_up_date: row.follow_up_date,
});

registerArrivalCategory(async (tx, { organization_id, appointment, day }) => {
  await arrivals.lockArrivals(tx, organization_id, appointment.patient_id, appointment.provider_id);
  const [settings, rows] = await Promise.all([
    repo.findCategorySettings(organization_id, tx),
    arrivals.findArrivalHistory({ organization_id, patient_ids: [appointment.patient_id], provider_ids: [appointment.provider_id], until: day }, tx),
  ]);
  const result = arrivalCategoryFor({
    provider_id: appointment.provider_id,
    day,
    windowDays: settings?.follow_up_window_days ?? 14,
    freeFollowUps: settings?.free_follow_ups ?? null,
    entries: rows.map(toEntry),
    excludeId: appointment.id,
  });
  // 056 (MVP v1.56 §9 rule 23): an arrival booked as a session of an open plan is a treatment session - no consultation fee; it never
  // anchors and never uses a follow-up (the basis above stays what the next real arrival would be).
  const plan = appointment.treatment_plan_id ? await arrivals.findPlanStatus(tx, appointment.treatment_plan_id) : null;
  if (plan && (plan.status === 'accepted' || plan.status === 'in_progress')) {
    return { ...result, category: 'treatment_session' as const, stamp: { visit_category: 'treatment_session' as const, follow_up_window_days_snapshot: null, free_follow_ups_snapshot: null } };
  }
  const isNew = result.category === 'new_consultation';
  return {
    ...result,
    stamp: {
      visit_category: result.category,
      follow_up_window_days_snapshot: isNew ? result.policy.window_days : null,
      free_follow_ups_snapshot: isNew ? result.policy.free_follow_ups : null,
    },
  };
});
