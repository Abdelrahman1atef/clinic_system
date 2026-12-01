import type {
  DetailedReport, DetailedReportAttachment, Letterhead, ReviewNotice, VisitDocument, VisitDocumentList, VisitDocumentTemplate,
} from '../../../api/visit-documents';
import { adminUser } from '../../mocks/api';

/** A signed-in member holding exactly `pairs` (every grant full scope). */
export const holding = (...pairs: string[]) => ({
  ...adminUser,
  permissions: pairs,
  scopes: Object.fromEntries(pairs.map((p) => [p, 'all'])) as Record<string, string>,
});

export const letterhead: Letterhead = {
  clinic: { id: 'org1', name: 'Smile Clinic', name_ar: null, license_number: 'MOH-9', phone: null, has_logo: false },
  branch: null,
  patient: null,
};

export const person = { id: 'u2', name: 'Dina Doctor', name_ar: null };

export const visitDocument = (over: Partial<VisitDocument> = {}): VisitDocument => ({
  id: 'd1',
  kind: 'medical_report',
  status: 'issued',
  number: 'MR-2026-00001',
  issued_at: '2026-11-05T10:00:00.000Z',
  branch_id: 'br1',
  patient: { id: 'p1', name: 'Sara Ahmed', name_ar: null, patient_number: 'P-0001' },
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', status: 'in_progress' },
  issuer: { ...person, specialty: null, license_number: 'L-1' },
  wording_confirmed: true,
  body_ar: null,
  body_en: 'The patient was examined and treated for a cavity.',
  patient_id_number: null,
  fixed_line: { en: 'This is a medical report. It is not a sick leave.', ar: 'هذا تقرير طبي وليس إجازة مرضية.' },
  cancelled: null,
  supersedes_id: null,
  superseded_by: null,
  created_at: '2026-11-05T10:00:00.000Z',
  ...over,
});

export const prefill = { body_en: 'Complaint: toothache\nDiagnosis: caries', body_ar: '' };

export const documentList = (over: Partial<VisitDocumentList> = {}): VisitDocumentList => ({
  documents: [],
  window_open: true,
  issuer: { is_provider: true, has_license: true },
  can_recommend_rest: true,
  rest_requirements: { treating_provider: true, provider_license: true, clinic_license: true },
  letterhead,
  wording_confirmed: { medical_report: true, review_notice: true },
  prefill,
  ...over,
});

export const reviewNotice = (over: Partial<ReviewNotice> = {}): ReviewNotice => ({
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', status: 'completed' },
  follow_up: { date: '2026-11-19', time: null, reason: 'Check the filling', source: 'visit' },
  doctor: person,
  letterhead,
  body_en: 'Please visit us again on 2026-11-19 for a review.',
  body_ar: 'يرجى مراجعتنا بتاريخ 2026-11-19.',
  ...over,
});

export const attachment = (id: string, over: Partial<DetailedReportAttachment> = {}): DetailedReportAttachment => ({
  id,
  title: `Image ${id}`,
  file_name: `${id}.jpg`,
  mime_type: 'image/jpeg',
  file_size: 100_000,
  category: 'xray',
  tooth_numbers: [],
  is_private: false,
  created_at: '2026-11-05T09:00:00.000Z',
  embeddable: true,
  ...over,
});

export const detailedReport = (over: Partial<DetailedReport> = {}): DetailedReport => ({
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', status: 'completed', start_time: '2026-11-05T08:00:00.000Z', end_time: '2026-11-05T09:00:00.000Z', reopened_at: null },
  doctor: person,
  letterhead,
  complaint: 'Toothache',
  clinical_notes: null,
  examination_notes: null,
  diagnoses: [{ id: 'g1', kind: 'diagnosis', code: 'K02.1', name: 'Dentin caries', name_ar: null, certainty: 'confirmed', tooth_numbers: [] }],
  procedures: [],
  prescriptions: null,
  intake: null,
  follow_up: { needed: false, date: null, notes: null },
  treatment_plan_id: null,
  attachments: [],
  ...over,
});

export const template = (kind: VisitDocumentTemplate['kind'], over: Partial<VisitDocumentTemplate> = {}): VisitDocumentTemplate => ({
  kind,
  body_en: kind === 'medical_report' ? 'Report on {{patient_name}} at {{clinic_name}}.\n\n{{statement}}' : 'Dear {{patient_name}}, please come back on {{follow_up_date}}.',
  body_ar: kind === 'medical_report' ? 'تقرير عن {{patient_name}} في {{clinic_name}}.\n\n{{statement}}' : 'عزيزي {{patient_name}}، نرجو مراجعتنا في {{follow_up_date}}.',
  is_seed: true,
  confirmed: false,
  confirmed_at: null,
  confirmed_by: null,
  updated_at: '2026-11-05T08:00:00.000Z',
  ...over,
});
