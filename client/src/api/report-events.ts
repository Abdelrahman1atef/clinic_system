import api from './client';

/** contracts/endpoints.md `POST /report-events` (021 US13, MVP §16 r15). */
export type ReportKind = 'chart' | 'perio_exam' | 'visit' | 'stability' | 'chart_image' | 'perio_image' | 'invoice' | 'receipt' | 'credit_note' | 'statement';
export type ReportFormat = 'pdf' | 'png' | 'svg';

export interface ReportEventInput {
  kind: ReportKind;
  patient_id: string;
  subject_id?: string;
  format: ReportFormat;
}

/** The server checks the subject's read grant per kind and records audit `print`; 204. */
export const recordReportEvent = async (input: ReportEventInput): Promise<void> => {
  await api.post('/report-events', input);
};
