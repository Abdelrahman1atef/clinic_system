/**
 * 021 research R4 / T002 (MVP v1.16 §7 rule 8): the patient hub's intake part — the patient's latest intake (020's
 * `latestForPatient`, with its body-mass index) — for the viewers who may read an intake: Encounters *Record intake*
 * or Encounters Read (MVP v1.15 §9 rule 18). An ordinary read: not audited.
 */
import * as intakeService from './intake.service';
import { registerSummarySource } from '../patient/patient.summary';

registerSummarySource({
  key: 'intake',
  permission: ['encounters:record_intake', 'encounters:read'],
  load: (patientId) => intakeService.latestForPatient(patientId),
});
