/**
 * 038 (MVP v1.34 §27.3 DM7) — a biopsy is tracked until its result is recorded and the patient told:
 * - 020's follow-up list gets a `biopsy` row while it awaits its result, or is resulted and the patient not yet told
 *   (`overdue` once it has waited longer than the turnaround); rows only for callers who may read dermatology records —
 *   the list's own grant (`follow_ups:read`) is also held by roles that must not see them;
 * - the bell's `biopsy_overdue` alert (warning) for its recorder, and for the clinic's Owners and Admins.
 */
import { addDays, isoDate, parseDate } from '../../shared/time';
import { personRef } from '../../shared/person';
import * as permissionService from '../permission/permission.service';
import { alertScopeOf, registerAlertSource, type AlertItem } from '../user/user.alerts';
import { registerFollowUpSource, type FollowUpRow, type FollowUpSource } from '../follow-up/follow-up.sources';
import { BIOPSY_TELL_DAYS, BIOPSY_TURNAROUND_DAYS } from './derm.constants';
import * as repo from './derm.repository';

const mayRead = async (userId: string): Promise<boolean> => {
  const permissions = await permissionService.effectivePermissions(userId);
  return Boolean(permissions?.some((p) => p.resource === 'derm_chart' && p.action === 'read'));
};

export const biopsySource: FollowUpSource = {
  kind: 'biopsy',
  async load(query, actor, scope) {
    if (!(await mayRead(actor.id))) return [];
    const rows = await repo.openBiopsies(actor.organization_id, scope === 'own' ? actor.id : query.provider_id);
    const overdueFrom = addDays(query.today, -BIOPSY_TURNAROUND_DAYS);
    return rows.map((b): FollowUpRow => {
      const taken = isoDate(b.taken_on);
      const awaiting = b.status === 'awaiting_result';
      return {
        kind: 'biopsy',
        id: b.id,
        follow_up_date: awaiting ? addDays(taken, BIOPSY_TURNAROUND_DAYS) : isoDate(b.resulted_on ?? b.taken_on),
        // The row's line: lesion number, method and what is still to do (the client words it in the reader's language).
        follow_up_notes: `#${b.lesion.number} · ${b.method} · ${awaiting ? 'awaiting_result' : 'patient_to_be_told'}`,
        // Audit CLN-10 (D10): a result not yet told to the patient is overdue too, once its result is a couple of days old (or it was already overdue).
        overdue: awaiting ? taken < overdueFrom : (b.resulted_on ? isoDate(b.resulted_on) < addDays(query.today, -BIOPSY_TELL_DAYS) : false) || taken < overdueFrom,
        patient: b.lesion.patient,
        provider: b.recorder,
        booking: null,
      };
    });
  },
};
registerFollowUpSource(biopsySource);

registerAlertSource({
  kind: 'biopsy_overdue',
  permission: 'derm_chart:read',
  load: async (viewer) => {
    // FR-014: the doctor who took the biopsy; Owners and Admins see every overdue biopsy of the clinic.
    const clinicWide = Boolean(viewer.roles?.some((r) => r === 'owner' || r === 'admin'));
    const ownOnly = alertScopeOf(viewer, 'derm_chart:read') === 'own' || !clinicWide;
    const before = parseDate(addDays(viewer.today, -BIOPSY_TURNAROUND_DAYS));
    const rows = await repo.overdueBiopsies(viewer.organization_id, before, ownOnly ? viewer.id : undefined);
    // Audit CLN-10 (D10): the alert stays open until the patient is told, whatever the result.
    const untold = await repo.untoldBiopsies(viewer.organization_id, parseDate(addDays(viewer.today, -BIOPSY_TELL_DAYS)), before, ownOnly ? viewer.id : undefined);
    return [...rows.map((b) => ({ b, key: 'alerts.biopsy_overdue' })), ...untold.map((b) => ({ b, key: 'alerts.biopsy_result_untold' }))].map(({ b, key }): AlertItem => {
      const patient = personRef(b.lesion.patient);
      return {
        kind: 'biopsy_overdue',
        severity: 'warning',
        title_key: key,
        params: { name: patient.name, name_ar: patient.name_ar, number: b.lesion.number, date: isoDate(b.taken_on), patient_id: b.lesion.patient.id },
        link: `/patients/${b.lesion.patient.id}?tab=skin&lesion=${b.lesion.id}`,
      };
    });
  },
});
