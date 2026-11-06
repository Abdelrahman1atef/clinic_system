import api from './client';

/** contracts/endpoints.md `POST /report-events` (021 US13, MVP §16 r15; 025 rule 15 — `business_report`). */
export type ReportKind =
  | 'chart' | 'perio_exam' | 'visit' | 'stability' | 'chart_image' | 'perio_image' | 'invoice' | 'receipt' | 'ticket' | 'credit_note' | 'statement' | 'business_report'
  // 038 (MVP v1.34 §27.3 DM10): the dermatology lesion summary and the photo consent form.
  | 'skin_summary' | 'photo_consent'
  // 053 (MVP v1.51 §16, §28 RX15): a prescription's print (Prescriptions Print).
  | 'prescription'
  // v1.63.14 (MVP §29 VD9): the visit documents' prints (Visit Documents Print; the detailed report needs Encounters Read).
  | 'medical_report' | 'review_notice' | 'detailed_report';
export type ReportFormat = 'pdf' | 'png' | 'svg';

export interface ReportEventInput {
  kind: ReportKind;
  /** Every kind but `business_report` (a printed *Reports* tab is about no patient). */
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
