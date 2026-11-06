import api from './client';

/**
 * v1.63.14 (MVP §29.3): visit documents - the medical report (issued, numbered, signed, immutable), the review notice and the detailed doctor's report (both printed from the live
 * visit), and the clinic's wording of the first two. The sick leave is NOT built (VD4, VD8): there is no such kind and no rest-days field.
 */

export type VisitDocumentStatus = 'issued' | 'cancelled';
export type TemplateKind = 'medical_report' | 'review_notice';

export interface PersonName {
  id: string;
  name: string;
  name_ar: string | null;
}

/** VD9: the print's letterhead and patient box (the clinic logo is read by any member from `organizationsApi.fetchLogo`). */
export interface Letterhead {
  clinic: { id: string; name: string; name_ar: string | null; license_number: string | null; phone: string | null; has_logo: boolean } | null;
  branch: { id: string; name: string; name_ar: string | null; address: string | null; city: string | null; phone: string | null } | null;
  patient: {
    id: string;
    patient_number: string;
    first_name: string;
    last_name: string;
    first_name_ar: string | null;
    last_name_ar: string | null;
    date_of_birth: string | null;
    gender: 'male' | 'female' | null;
    national_id: string | null;
    status: string;
  } | null;
}

export interface VisitDocument {
  id: string;
  kind: 'medical_report';
  status: VisitDocumentStatus;
  /** `MR-YYYY-NNNNN`. */
  number: string;
  issued_at: string;
  branch_id: string;
  patient: PersonName & { patient_number: string };
  encounter: { id: string; encounter_number: string; encounter_date: string; status: string };
  issuer: PersonName & { specialty: string | null; license_number: string };
  /** The wording was confirmed when this was issued - an unconfirmed one prints (and reprints) with the sample mark. */
  wording_confirmed: boolean;
  /** The text as printed, fixed at issue (the template's wording with the doctor's statement in its slot). */
  body_ar: string | null;
  body_en: string | null;
  patient_id_number: string | null;
  /** VD5: printed on every medical report in both languages, not editable. */
  fixed_line: { en: string; ar: string };
  cancelled: { at: string; by: PersonName | null; reason: string | null } | null;
  supersedes_id: string | null;
  superseded_by: { id: string; number: string } | null;
  created_at: string;
}

export type VisitDocumentWithLetterhead = VisitDocument & { letterhead: Letterhead };

export interface VisitDocumentList {
  documents: VisitDocument[];
  window_open: boolean;
  issuer: { is_provider: boolean; has_license: boolean };
  letterhead: Letterhead;
  wording_confirmed: Partial<Record<TemplateKind, boolean>>;
  /** VD5: the editable text a medical report is prefilled with from the visit (complaint, diagnoses, procedures). */
  prefill: { body_en: string; body_ar: string };
}

export interface IssueInput {
  kind: 'medical_report';
  body_en?: string | null;
  body_ar?: string | null;
  /** The cancelled report this one corrects (VD11). */
  supersedes_id?: string | null;
}

export interface CorrectionPrefill {
  cancelled: VisitDocument;
  prefill: { supersedes_id: string; body_ar: string | null; body_en: string | null };
}

export interface ReviewNotice {
  encounter: { id: string; encounter_number: string; encounter_date: string; status: string };
  follow_up: { date: string; time: string | null; reason: string | null; source: 'visit' | 'appointment' };
  doctor: PersonName | null;
  letterhead: Letterhead;
  body_en: string;
  body_ar: string;
}

export interface DetailedReportAttachment {
  id: string;
  title: string | null;
  file_name: string;
  mime_type: string;
  file_size: number;
  category: string;
  tooth_numbers: number[];
  is_private: boolean;
  created_at: string;
  /** VD10: a JPEG or PNG under 5 MB can be embedded; every other file is listed by name and date only. */
  embeddable: boolean;
}

export interface DetailedReport {
  encounter: { id: string; encounter_number: string; encounter_date: string; status: string; start_time: string; end_time: string | null; reopened_at: string | null };
  doctor: PersonName | null;
  letterhead: Letterhead;
  complaint: string | null;
  clinical_notes: string | null;
  examination_notes: string | null;
  diagnoses: { id: string; kind: string; code: string | null; name: string; name_ar: string | null; certainty: string | null; tooth_numbers: number[] }[];
  procedures: { id: string; name: string; status: string; tooth_number: number | null; surfaces: string[]; kind: string | null; planned: boolean; diagnosis: { name: string; name_ar: string | null } | null }[];
  /** `null` = the printer may not read prescriptions (the section is left out, FR-085). */
  prescriptions: { id: string; number: string | null; issued_at: string | null; items: { generic_name: string; generic_name_ar: string | null; form: string; strength: string | null; dose: number; dose_unit: string; frequency: string; duration_days: number | null; instructions_en: string | null; instructions_ar: string | null }[] }[] | null;
  /** The visit's intake values as the intake endpoint answers them (`null` = none recorded). */
  intake: Record<string, unknown> | null;
  follow_up: { needed: boolean; date: string | null; notes: string | null };
  treatment_plan_id: string | null;
  /** `null` = the printer may not read documents. */
  attachments: DetailedReportAttachment[] | null;
}

export interface VisitDocumentTemplate {
  kind: TemplateKind;
  body_en: string;
  body_ar: string;
  is_seed: boolean;
  confirmed: boolean;
  confirmed_at: string | null;
  confirmed_by: string | null;
  updated_at: string;
}

export const visitDocumentsApi = {
  forEncounter: async (encounterId: string): Promise<VisitDocumentList> => (await api.get(`/encounters/${encounterId}/visit-documents`)).data.data,
  forPatient: async (patientId: string): Promise<VisitDocument[]> => (await api.get(`/patients/${patientId}/visit-documents`)).data.data,
  get: async (id: string): Promise<VisitDocumentWithLetterhead> => (await api.get(`/visit-documents/${id}`)).data.data,
  issue: async (encounterId: string, input: IssueInput): Promise<VisitDocument> => (await api.post(`/encounters/${encounterId}/visit-documents`, input)).data.data,
  cancel: async (id: string, reason: string): Promise<VisitDocument> => (await api.post(`/visit-documents/${id}/cancel`, { reason })).data.data,
  correct: async (id: string, reason: string): Promise<CorrectionPrefill> => (await api.post(`/visit-documents/${id}/correct`, { reason })).data.data,
  reviewNotice: async (encounterId: string): Promise<ReviewNotice> => (await api.get(`/encounters/${encounterId}/visit-documents/review-notice`)).data.data,
  detailedReport: async (encounterId: string): Promise<DetailedReport> => (await api.get(`/encounters/${encounterId}/detailed-report`)).data.data,
  templates: async (): Promise<VisitDocumentTemplate[]> => (await api.get('/visit-document-templates')).data.data,
  updateTemplate: async (kind: TemplateKind, input: { body_en: string; body_ar: string }): Promise<VisitDocumentTemplate> => (await api.put(`/visit-document-templates/${kind}`, input)).data.data,
  confirmTemplate: async (kind: TemplateKind): Promise<VisitDocumentTemplate> => (await api.post(`/visit-document-templates/${kind}/confirm`)).data.data,
};
