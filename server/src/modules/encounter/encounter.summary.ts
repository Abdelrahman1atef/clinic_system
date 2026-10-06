/**
 * 021 research R4 (MVP v1.16 §7 rule 8): the patient hub's visit parts — the last three visits with their counts
 * and the findings still suspected or provisional — registered as summary sources (module import = registration).
 * Encounters Read with its own scope: a doctor sees only their own visits (§20 note a).
 */
import * as repo from './encounter.repository';
import { isoDate } from '../../shared/time';
import { personRef } from '../../shared/person';
import { registerSummarySource, scopeOf, type SummaryViewer } from '../patient/patient.summary';

const PERMISSION = 'encounters:read';
const RECENT = 3;
const OPEN_FINDINGS = 20;

const ownProvider = (viewer: SummaryViewer) => (scopeOf(viewer, PERMISSION) === 'own' ? viewer.id : undefined);

registerSummarySource({
  key: 'recent_encounters',
  permission: PERMISSION,
  load: async (patientId, organizationId, viewer) => {
    const rows = await repo.findRecentForPatient(patientId, organizationId, ownProvider(viewer), RECENT);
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
  load: (patientId, organizationId, viewer) => repo.findOpenFindings(patientId, organizationId, ownProvider(viewer), OPEN_FINDINGS),
});
