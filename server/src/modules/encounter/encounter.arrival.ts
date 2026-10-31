/**
 * 054 (MVP v1.54 §9 rule 23): the encounter module's answer to the arrival seam — under the (organisation, patient, provider) lock
 * it reads the arrivals and fixes the category (and, for a new consultation, the clinic's policy of that day). Registered on import.
 */
import { registerArrivalCategory } from '../../shared/arrival-category';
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
});
