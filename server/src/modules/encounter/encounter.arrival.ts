/**
 * 054 (MVP v1.54 §9 rule 23): the encounter module's answer to the arrival seam — under the (organisation, patient, provider) lock
 * it reads the arrivals and fixes the category (and, for a new consultation, the clinic's policy of that day). Registered on import.
 */
import type { Prisma } from '@prisma/client';
import { registerArrivalCategory, type ArrivalDecision, type ArrivalSubject } from '../../shared/arrival-category';
import { arrivalCategoryFor, type ArrivalEntry } from '../../shared/visit-category';
import * as arrivals from './encounter.arrival.repository';
import * as repo from './encounter.repository';
import { isoDate } from '../../shared/time';

const addDays = (day: string, n: number) => isoDate(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000));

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

/**
 * The 054 rule over the arrivals of the patient with the provider up to `day` (the lock must already be held): new consultation or
 * follow-up, with the step that writes its follow-up records. Used by the arrival and by the doctor's classification of a pending visit.
 */
export const decideByRule = async (tx: Prisma.TransactionClient, { organization_id, appointment, day }: ArrivalSubject): Promise<ArrivalDecision> => {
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
  const isNew = result.category === 'new_consultation';
  return {
    ...result,
    stamp: { visit_category: result.category },
    record: async (client, appointment_id) => {
      await arrivals.clearRecordsOf(client, appointment_id);
      const anchor = result.basis.anchor;
      if (isNew) {
        // An ended entitlement is marked closed by the arrival that found it ended (once).
        if (anchor && result.basis.reason !== 'first_visit') await arrivals.closeEntitlement(client, anchor.id, result.basis.reason);
        await arrivals.createEntitlement(client, {
          organization_id,
          patient_id: appointment.patient_id,
          provider_id: appointment.provider_id,
          anchor_appointment_id: appointment_id,
          window_days: result.policy.window_days,
          allowed_count: result.policy.free_follow_ups,
          fee_snapshot: await arrivals.findConsultationFee(client, organization_id, appointment.provider_id),
          starts_on: day,
          ends_on: addDays(day, result.policy.window_days),
        });
      } else if (anchor) {
        await arrivals.redeem(client, organization_id, anchor.id, appointment_id);
      }
    },
  };
};

registerArrivalCategory(async (tx, subject) => {
  const { organization_id, appointment } = subject;
  await arrivals.lockArrivals(tx, organization_id, appointment.patient_id, appointment.provider_id);
  const result = await decideByRule(tx, subject);
  // The basis above stays what the next real arrival would be; a session and a pending arrival neither anchor nor use a follow-up.
  const withoutRecords = (category: 'treatment_session' | 'pending_classification'): ArrivalDecision => ({
    ...result,
    category,
    stamp: { visit_category: category },
    record: (client, appointment_id) => arrivals.clearRecordsOf(client, appointment_id),
  });
  // 056 (MVP v1.56 §9 rule 23): an arrival booked as a session of an open plan is a treatment session - no consultation fee.
  const plan = appointment.treatment_plan_id ? await arrivals.findPlanStatus(tx, appointment.treatment_plan_id) : null;
  if (plan && (plan.status === 'accepted' || plan.status === 'in_progress')) return withoutRecords('treatment_session');
  // Owner review 2026-10-31: the patient has an Accepted / In-progress plan and the desk did not link the visit to it - no consultation
  // fee, no automatic exemption, no invoice for a consultation; the doctor classifies the visit (a session of the plan, or a consultation).
  if (!appointment.treatment_plan_id && (await arrivals.hasOpenPlan(tx, appointment.patient_id))) return withoutRecords('pending_classification');
  return result;
});
