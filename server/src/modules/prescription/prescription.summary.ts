/**
 * 053 phase 1b (MVP v1.51 §7 rule 8, §28 RX20) — the patient hub's `prescriptions` summary, gated on `prescriptions:read`: the
 * last three issued or cancelled prescriptions (the *Overview* card *Recent prescriptions*, with *Print*), the courses still
 * running (the header's *On course* chip — nothing is written into `current_medications`) and, for a reader who writes
 * prescriptions, the open visit a *Repeat* would go into (their own for a Doctor; any in their branches for Owner and Admin).
 * Omitted (`null`) for a patient with no prescription.
 */
import { dateInZone } from '../../shared/time';
import { worksIn } from '../branch/branch.service';
import { registerSummarySource, scopeOf } from '../patient/patient.summary';
import * as repo from './prescription.repository';
import { runningCourses } from './prescription.service';
import { RECENT_COUNT } from './prescription.constants';

const nameOf = (u: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null }) => ({
  name: `${u.first_name} ${u.last_name}`.trim(),
  name_ar: u.first_name_ar ? `${u.first_name_ar} ${u.last_name_ar ?? ''}`.trim() : null,
});

registerSummarySource({
  key: 'prescriptions',
  permission: 'prescriptions:read',
  load: async (patientId, organizationId, viewer) => {
    const timeZone = await repo.findTimezone(organizationId);
    const today = dateInZone(new Date(), timeZone);
    const [recent, courses] = await Promise.all([repo.recentForPatient(patientId, organizationId, RECENT_COUNT), runningCourses(patientId, organizationId, timeZone, today)]);
    if (recent.length === 0 && courses.length === 0) return null;
    const writes = viewer.permissions.has('prescriptions:write');
    const own = scopeOf(viewer, 'prescriptions:write') === 'own';
    const open = writes ? (await repo.openVisitsOfPatient(patientId, organizationId, own ? viewer.id : null)).find((v) => worksIn(v.branch_id)) : undefined;
    return {
      recent: recent.map((p) => ({
        id: p.id,
        number: p.number,
        status: p.status,
        issued_at: p.issued_at,
        encounter_id: p.encounter_id,
        prescriber: nameOf(p.prescriber),
        items: p.items,
      })),
      on_course: courses.map(({ number, generic_name, ends_on }) => ({ number, generic_name, ends_on })),
      /** RX19 / RX20: where *Repeat* puts the new draft (`null` = no open visit the reader may prescribe in). */
      open_visit: open ? { id: open.id, encounter_number: open.encounter_number } : null,
    };
  },
});
