import api from './client';

/** contracts/endpoints.md `POST /report-events` (021 US13, MVP §16 r15; 025 rule 15 — `business_report`). */
export type ReportKind =
  | 'chart' | 'perio_exam' | 'visit' | 'stability' | 'chart_image' | 'perio_image' | 'invoice' | 'receipt' | 'ticket' | 'credit_note' | 'statement' | 'business_report'
  // 038 (MVP v1.34 §27.3 DM10): the dermatology lesion summary and the photo consent form.
  | 'skin_summary' | 'photo_consent'
  // 062 FR-030: the treatment plan's PDF.
  | 'treatment_plan'
  // 053 (MVP v1.51 §16, §28 RX15): a prescription's print (Prescriptions Print).
  | 'prescription'
  // v1.63.14 (MVP §29 VD9): the visit documents' prints (Visit Documents Print; the detailed report needs Encounters Read).
  | 'medical_report' | 'review_notice' | 'detailed_report' | 'medical_rest_recommendation'
  // 062 (FR-052): the 3-D perio model download (patient-scoped, `glb`) and the cash documents (not patient-scoped, `pdf`).
  | 'perio_model' | 'cash_summary' | 'collections_slip' | 'cash_count_slip';
export type ReportFormat = 'pdf' | 'png' | 'svg' | 'glb';

export interface ReportEventInput {
  kind: ReportKind;
  /** Every kind but `business_report`, `cash_summary`, `collections_slip` and `cash_count_slip` (about no patient). */
  patient_id?: string;
  subject_id?: string;
  format: ReportFormat;
  /** `business_report`: the tab printed, and its period (`YYYY-MM-DD`). */
  report?: 'revenue' | 'patients' | 'appointments' | 'outstanding';
  from?: string;
  to?: string;
}

/** The server checks the subject's read grant per kind and records audit `print`; 204. */
export const recordReportEvent = async (input: ReportEventInput): Promise<void> => {
  await api.post('/report-events', input);
};
