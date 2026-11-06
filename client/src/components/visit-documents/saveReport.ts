import * as documentsApi from '../../api/documents';

/**
 * v1.63.14 (MVP §29 VD12, §16): *Save to documents* - the report's PDF filed in the patient's documents under the category `report`, linked to the visit.
 * The same upload the print menu uses (`components/reports/ReportMenu`).
 */
export const saveReportToDocuments = async ({ patientId, encounterId, blob, fileName }: { patientId: string; encounterId: string; blob: Blob; fileName: string }) => {
  const form = new FormData();
  form.append('patient_id', patientId);
  form.append('category', 'report');
  form.append('encounter_id', encounterId);
  form.append('file', blob, fileName);
  return documentsApi.upload(form);
};
