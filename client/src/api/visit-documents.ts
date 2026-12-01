import api from './client';
import type { DocumentAssetSelection, DocumentAssetSnapshot } from './users';

/**
 * MVP §29.3: issued medical reports and country-specific non-statutory rest recommendations, visit exports, and clinic wording.
 */

export type VisitDocumentStatus = 'issued' | 'cancelled';
export type TemplateKind = 'medical_report' | 'review_notice';

export interface MedicalRestTemplate {
  id: string;
  country: 'EG' | 'SA';
  document_type: 'medical_rest_recommendation';
  layout: 'standard' | 'compact';
  title_en: string;
  title_ar: string;
  purpose_en: string;
  purpose_ar: string;
  required_fields_en: string[];
  required_fields_ar: string[];
  use_notes_en: string;
  use_notes_ar: string;
  wording_en: string;
  wording_ar: string;
  sections: { patient: true; recommendation_period: true; treating_clinician: true };
}

export interface MedicalRestTemplateSnapshot extends MedicalRestTemplate {
  disclaimer_en: string;
  disclaimer_ar: string;
}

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
  provider_assets?: DocumentAssetSnapshot | null;
  has_provider_assets?: boolean;
  id: string;
  kind: 'medical_report' | 'medical_rest_recommendation';
  rest_start?: string;
  rest_end?: string;
  rest_letterhead?: Pick<Letterhead, 'clinic' | 'branch'> & { patient_name: string; patient_name_ar: string };
  rest_template?: MedicalRestTemplateSnapshot | null;
  status: VisitDocumentStatus;
  /** `MR-YYYY-NNNNN` or `RR-YYYY-NNNNN`. */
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
  rest_available?: boolean;
  can_recommend_rest?: boolean;
  /** The server's distinct issue prerequisites, so the UI can guide the user to the missing setting. */
  rest_requirements?: { treating_provider: boolean; provider_license: boolean; clinic_license: boolean };
  rest_template?: MedicalRestTemplate | null;
  encounter_date?: string;
  window_open: boolean;
  issuer: { is_provider: boolean; has_license: boolean };
  letterhead: Letterhead;
  wording_confirmed: Partial<Record<TemplateKind, boolean>>;
  /** VD5: the editable text a medical report is prefilled with from the visit (complaint, diagnoses, procedures). */
  prefill: { body_en: string; body_ar: string };
}

export interface IssueInput extends DocumentAssetSelection {
  kind: VisitDocument['kind'];
  rest_start?: string;
  rest_end?: string;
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

export interface MedicalRestTemplateCatalog {
  country: string | null;
  templates: MedicalRestTemplate[];
  selected_id: string | null;
}

export const visitDocumentsApi = {
  forEncounter: async (encounterId: string) => (await api.get<VisitDocumentList>(`/encounters/${encounterId}/visit-documents`)).data,
  forPatient: async (patientId: string) => (await api.get<VisitDocument[]>(`/patients/${patientId}/visit-documents`)).data,
  get: async (id: string) => (await api.get<VisitDocumentWithLetterhead>(`/visit-documents/${id}`)).data,
  issue: async (encounterId: string, input: IssueInput) => (await api.post<VisitDocument>(`/encounters/${encounterId}/visit-documents`, input)).data,
  cancel: async (id: string, reason: string) => (await api.post<VisitDocument>(`/visit-documents/${id}/cancel`, { reason })).data,
  correct: async (id: string, reason: string) => (await api.post<CorrectionPrefill>(`/visit-documents/${id}/correct`, { reason })).data,
  reviewNotice: async (encounterId: string) => (await api.get<ReviewNotice>(`/encounters/${encounterId}/visit-documents/review-notice`)).data,
  detailedReport: async (encounterId: string) => (await api.get<DetailedReport>(`/encounters/${encounterId}/detailed-report`)).data,
  templates: async () => (await api.get<VisitDocumentTemplate[]>('/visit-document-templates')).data,
  updateTemplate: async (kind: TemplateKind, input: { body_en: string; body_ar: string }) =>
    (await api.put<VisitDocumentTemplate>(`/visit-document-templates/${kind}`, input)).data,
  confirmTemplate: async (kind: TemplateKind) => (await api.post<VisitDocumentTemplate>(`/visit-document-templates/${kind}/confirm`)).data,
  medicalRestCatalog: async () => (await api.get<MedicalRestTemplateCatalog>('/visit-document-templates/medical-rest-recommendation/catalog')).data,
  selectMedicalRestTemplate: async (template_id: string) =>
    (await api.put<MedicalRestTemplateCatalog>('/visit-document-templates/medical-rest-recommendation/selection', { template_id })).data,
};
