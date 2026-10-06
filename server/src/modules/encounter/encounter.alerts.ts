/**
 * 021 research R32 (MVP v1.16 §6 rule 12): the bell's `follow_up_due` alerts — completed visits whose follow-up date
 * falls within the next 7 days (today included, the organisation's day) and that still need booking: no later
 * completed visit with the same provider (the follow-up took place) and no appointment with them from today on.
 * Overdue follow-ups stay on the follow-up list (020). Encounters Read with its scope (§20 note a): a doctor sees their
 * own. Each alert leads to the visit that asked for the follow-up.
 */
import { personRef } from '../../shared/person';
import { addDays, isoDate, parseDate } from '../../shared/time';
import { alertScopeOf, registerAlertSource, type AlertItem } from '../user/user.alerts';
import * as repo from './encounter.repository';

const PERMISSION = 'encounters:read';

/** How far ahead a follow-up counts as due (MVP v1.16 §6 rule 12). */
export const FOLLOW_UP_ALERT_DAYS = 7;

const pairKey = (patientId: string, providerId: string) => `${patientId}:${providerId}`;

registerAlertSource({
  kind: 'follow_up_due',
  permission: PERMISSION,
  load: async (viewer) => {
    const from = parseDate(viewer.today);
    const own = alertScopeOf(viewer, PERMISSION) === 'own';
    const candidates = await repo.findFollowUpsDue(viewer.organization_id, from, parseDate(addDays(viewer.today, FOLLOW_UP_ALERT_DAYS)), own ? viewer.id : undefined);
    if (candidates.length === 0) return [];

    const patientIds = [...new Set(candidates.map((c) => c.patient_id))];
    const providerIds = [...new Set(candidates.map((c) => c.provider_id))];
    const [completed, booked] = await Promise.all([
      repo.findCompletedVisitStarts(viewer.organization_id, patientIds, providerIds),
      repo.findBookedPairs(viewer.organization_id, patientIds, providerIds, from),
    ]);
    const latest = new Map<string, number>();
    for (const visit of completed) {
      const key = pairKey(visit.patient_id, visit.provider_id);
      latest.set(key, Math.max(latest.get(key) ?? 0, visit.start_time.getTime()));
    }
    const bookedPairs = new Set(booked.map((a) => pairKey(a.patient_id, a.provider_id)));

    return candidates
      .filter((c) => {
        const key = pairKey(c.patient_id, c.provider_id);
        return (latest.get(key) ?? 0) <= c.start_time.getTime() && !bookedPairs.has(key);
      })
      .map((c): AlertItem => {
        const date = isoDate(c.follow_up_date as Date);
        const patient = personRef(c.patient);
        return {
          kind: 'follow_up_due',
          severity: date === viewer.today ? 'warning' : 'info',
          title_key: 'alerts.follow_up_due',
          params: { name: patient.name, name_ar: patient.name_ar, date, encounter_id: c.id },
          link: `/encounters/${c.id}`,
        };
      });
  },
});
