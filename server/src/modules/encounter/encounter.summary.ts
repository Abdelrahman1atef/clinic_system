/**
 * 021 research R4 (MVP v1.16 §7 rule 8): the patient hub's visit parts — the last three visits with their counts
 * and the findings still suspected or provisional — registered as summary sources (module import = registration).
 * Encounters Read. v1.29 (audit 2026-10-19, AUD-20, clinical continuity): on one patient's hub a doctor or assistant
 * sees all of that patient's visits, whoever the provider — the timeline already did; the own scope (§20 note a) keeps
 * applying to the visit lists, follow-ups and reports.
 */
import * as repo from './encounter.repository';
import { isoDate } from '../../shared/time';
import { personRef } from '../../shared/person';
import { registerSummarySource } from '../patient/patient.summary';

const PERMISSION = 'encounters:read';
const RECENT = 3;
const OPEN_FINDINGS = 20;

registerSummarySource({
  key: 'recent_encounters',
  permission: PERMISSION,
  load: async (patientId, organizationId) => {
    const rows = await repo.findRecentForPatient(patientId, organizationId, undefined, RECENT);
    return rows.map((e) => ({
      id: e.id,
      encounter_number: e.encounter_number,
      date: isoDate(e.encounter_date),
      status: e.status,
      chief_complaint: e.chief_complaint,
      provider: personRef(e.provider),
      findings_count: e._count.diagnoses,
      procedures_count: e._count.procedures,
    }));
  },
});

registerSummarySource({
  key: 'open_findings',
  permission: PERMISSION,
  load: (patientId, organizationId) => repo.findOpenFindings(patientId, organizationId, undefined, OPEN_FINDINGS),
});
