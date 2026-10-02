/**
 * 021 US11 (FR-076, research R2/R32) — where a confirmed assessment's recall date shows outside the perio
 * module, registered on import (`perio.routes.ts`) like every other module's cross-cutting sources:
 * - 020's follow-up list gets a `recall` row (kind `recall`; this source never looks for a booking, so `booking`
 *   is always `null` — "not booked" filters still apply through the service);
 * - the bell's `recall_due` alert (warning on the day, danger once overdue).
 * A recall is dropped once a later exam of the same patient has been completed (it has been superseded).
 */
import { isoDate, parseDate } from '../../shared/time';
import { personRef } from '../../shared/person';
import { alertScopeOf, registerAlertSource, type AlertItem } from '../user/user.alerts';
import { registerFollowUpSource, type FollowUpRow, type FollowUpSource } from '../follow-up/follow-up.sources';
import * as repo from './perio.repository';

type RecallCandidate = Awaited<ReturnType<typeof repo.findRecallCandidates>>[number];

/** Candidates whose exam is still the patient's latest completed one (a later exam would have superseded it). */
const currentOnly = async (organization_id: string, candidates: RecallCandidate[]): Promise<RecallCandidate[]> => {
  const latest = await repo.findLatestCompletedExamIds(organization_id);
  return candidates.filter((c) => latest.get(c.exam.patient.id) === c.perio_exam_id);
};

/** Mirrors the built-in `follow_up` source's twelve-month window (020 research R7, spec clarification 3). */
const twelveMonthsBefore = (today: string): Date => {
  const day = parseDate(today);
  day.setUTCFullYear(day.getUTCFullYear() - 1);
  return day;
};

export const recallSource: FollowUpSource = {
  kind: 'recall',
  async load(query, actor, scope) {
    const candidates = await repo.findRecallCandidates(actor.organization_id, {
      provider_id: scope === 'own' ? actor.id : query.provider_id,
      notBefore: query.older ? undefined : twelveMonthsBefore(query.today),
    });
    const current = await currentOnly(actor.organization_id, candidates);
    return current.map((c): FollowUpRow => {
      const date = isoDate(c.next_recall_date as Date);
      return {
        kind: 'recall',
        id: c.id,
        follow_up_date: date,
        follow_up_notes: null,
        overdue: date < query.today,
        patient: c.exam.patient,
        provider: c.exam.examiner,
        booking: null,
      };
    });
  },
};
registerFollowUpSource(recallSource);

registerAlertSource({
  kind: 'recall',
  permission: 'perio_chart:read',
  load: async (viewer) => {
    const ownOnly = alertScopeOf(viewer, 'perio_chart:read') === 'own';
    const candidates = await repo.findRecallCandidates(viewer.organization_id, { provider_id: ownOnly ? viewer.id : undefined });
    const current = await currentOnly(viewer.organization_id, candidates);
    const items: AlertItem[] = [];
    for (const c of current) {
      const date = isoDate(c.next_recall_date as Date);
      if (date > viewer.today) continue; // due today or overdue only
      const patient = personRef(c.exam.patient);
      items.push({
        kind: 'recall_due',
        severity: date < viewer.today ? 'danger' : 'warning',
        title_key: 'alerts.recall_due',
        params: { name: patient.name, name_ar: patient.name_ar, date, patient_id: c.exam.patient.id },
        link: `/patients/${c.exam.patient.id}?tab=perio`,
      });
    }
    return items;
  },
});
