import api from './client';
import type { DocumentDto } from './documents';

/** 038 (MVP v1.34 §27.4): the dermatology module's endpoints and shapes (contracts/derm-api.md). */

export type DermView = 'front' | 'back';
export type DermSide = 'left' | 'right' | 'midline' | 'none';
export type DermAnswer = 'yes' | 'no' | 'not_assessed';
export type LesionStatus = 'active' | 'resolved' | 'excised';
export type BiopsyMethod = 'shave' | 'punch' | 'incisional' | 'excisional';
export type BiopsyStatus = 'awaiting_result' | 'resulted' | 'cancelled';
export type Margins = 'clear' | 'involved' | 'not_stated';
export type InformedHow = 'in_person' | 'phone' | 'message';
export type SettingsKind = 'laser' | 'cryotherapy' | 'injection';

export const LESION_TYPES = ['macule', 'patch', 'papule', 'plaque', 'nodule', 'vesicle', 'bulla', 'pustule', 'wheal', 'cyst', 'erosion', 'ulcer', 'crust', 'scale', 'scar', 'naevus', 'other'] as const;
export const COLOURS = ['skin_coloured', 'pink', 'red', 'purple', 'brown', 'dark_brown', 'black', 'blue_grey', 'white', 'yellow', 'multicoloured'] as const;
export const BORDERS = ['well_defined', 'ill_defined', 'irregular'] as const;
export const DISTRIBUTIONS = ['single', 'grouped', 'linear', 'annular', 'scattered', 'symmetrical', 'generalised'] as const;
export const ABCDE = ['asymmetry', 'border_irregular', 'colour_varied', 'diameter_6mm', 'evolving'] as const;
export const BIOPSY_METHODS: readonly BiopsyMethod[] = ['shave', 'punch', 'incisional', 'excisional'];
export const MARGINS: readonly Margins[] = ['clear', 'involved', 'not_stated'];
export const INFORMED_HOW: readonly InformedHow[] = ['in_person', 'phone', 'message'];
export const SETTINGS_KINDS: readonly SettingsKind[] = ['laser', 'cryotherapy', 'injection'];

export type AbcdeField = (typeof ABCDE)[number];
export type AbcdeAnswers = Record<AbcdeField, DermAnswer>;

export interface PersonRef {
  id: string;
  name: string;
}

export interface Observation extends AbcdeAnswers {
  id: string;
  lesion_id: string;
  encounter_id: string | null;
  observed_on: string;
  size_mm: number | null;
  dermoscopy_note: string | null;
  note: string | null;
  recorded_by: PersonRef | null;
  created_at: string;
}

export interface Lesion {
  id: string;
  patient_id: string;
  number: number;
  body_site: string;
  side: DermSide;
  view: DermView;
  pos_x: number;
  pos_y: number;
  lesion_type: string;
  size_mm: number | null;
  colour: string | null;
  border: string | null;
  distribution: string | null;
  note: string | null;
  status: LesionStatus;
  status_on: string | null;
  warning_abcde: boolean;
  clinical_concern: boolean;
  first_encounter_id: string | null;
  created_by: PersonRef | null;
  created_at: string;
  updated_at: string;
}

export interface SkinLesion extends Lesion {
  photo_count: number;
  open_biopsy: boolean;
  latest_observation: Observation | null;
}

export interface Consent {
  id: string;
  patient_id: string;
  clinical_record: boolean;
  teaching: boolean;
  publication: boolean;
  consented_on: string;
  verbal: boolean;
  signed_document_id: string | null;
  withdrawn_on: string | null;
  recorded_by: PersonRef | null;
  created_at: string;
  allows_photos: boolean;
}

export interface Skin {
  lesions: SkinLesion[];
  consent: Consent | null;
  counts: { active: number; flagged: number; resolved: number };
}

export interface Photo {
  id: string;
  lesion_id: string;
  document_id: string;
  observation_id: string | null;
  title: string | null;
  file_name: string;
  mime_type: string;
  encounter_id: string | null;
  observed_on: string | null;
  size_mm: number | null;
  created_at: string;
}

export interface Biopsy {
  id: string;
  lesion_id: string;
  encounter_id: string | null;
  procedure_id: string | null;
  taken_on: string;
  method: BiopsyMethod;
  laboratory: string | null;
  specimen_label: string | null;
  status: BiopsyStatus;
  cancel_reason: string | null;
  diagnosis: { item_id: string | null; code: string | null; name: string; name_ar: string | null; text: string | null } | null;
  margins: Margins | null;
  resulted_on: string | null;
  report_document_id: string | null;
  patient_informed_on: string | null;
  patient_informed_how: InformedHow | null;
  recorded_by: PersonRef | null;
  resulted_by: PersonRef | null;
}

export interface LesionProcedure {
  procedure_id: string;
  name: string;
  performed_at: string;
  status: string;
  encounter_id: string;
  kind: SettingsKind;
  settings: Record<string, string | number | null>;
}

export interface LesionDetail extends Lesion {
  observations: Observation[];
  photos: Photo[];
  biopsies: Biopsy[];
  procedures: LesionProcedure[];
}

export interface LesionInput {
  body_site: string;
  side: DermSide;
  view: DermView;
  pos_x: number;
  pos_y: number;
  lesion_type: string;
  size_mm?: number | null;
  colour?: string | null;
  border?: string | null;
  distribution?: string | null;
  note?: string | null;
  encounter_id?: string | null;
}

export interface LesionPatch extends Partial<Omit<LesionInput, 'encounter_id'>> {
  status?: LesionStatus;
  status_on?: string | null;
  clinical_concern?: boolean;
  expected_updated_at?: string;
}

export interface ObservationInput extends Partial<AbcdeAnswers> {
  observed_on: string;
  size_mm?: number | null;
  dermoscopy_note?: string | null;
  note?: string | null;
  encounter_id?: string | null;
}

export interface DermSettings {
  procedure_id: string;
  kind: SettingsKind;
  settings: Record<string, string | number | null>;
  lesion_ids: string[];
  updated_at: string;
}

export const dermApi = {
  skin: (patientId: string) => api.get<Skin>(`/patients/${patientId}/skin`).then((r) => r.data),
  createLesion: (patientId: string, body: LesionInput) => api.post<Lesion>(`/patients/${patientId}/lesions`, body).then((r) => r.data),
  lesion: (id: string) => api.get<LesionDetail>(`/derm-lesions/${id}`).then((r) => r.data),
  updateLesion: (id: string, body: LesionPatch) => api.patch<Lesion & { overwritten: boolean }>(`/derm-lesions/${id}`, body).then((r) => r.data),
  deleteLesion: (id: string) => api.delete(`/derm-lesions/${id}`).then(() => undefined),
  addObservation: (lesionId: string, body: ObservationInput) =>
    api.post<{ observation: Observation; lesion: Lesion }>(`/derm-lesions/${lesionId}/observations`, body).then((r) => r.data),
  addPhoto: (lesionId: string, form: FormData, onProgress?: (fraction: number) => void) =>
    api
      .post<{ photo: Photo; document: DocumentDto }>(`/derm-lesions/${lesionId}/photos`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (onProgress && evt.total) onProgress(evt.loaded / evt.total);
        },
      })
      .then((r) => r.data),
  removePhoto: (lesionId: string, photoId: string) => api.delete(`/derm-lesions/${lesionId}/photos/${photoId}`).then(() => undefined),
  addBiopsy: (lesionId: string, body: { taken_on: string; method: BiopsyMethod; laboratory?: string | null; specimen_label?: string | null; encounter_id?: string | null; procedure_id?: string | null }) =>
    api.post<Biopsy>(`/derm-lesions/${lesionId}/biopsies`, body).then((r) => r.data),
  recordResult: (id: string, body: { resulted_on: string; diagnosis_item_id?: string | null; diagnosis_text?: string | null; margins: Margins; report_document_id?: string | null }) =>
    api.post<Biopsy>(`/derm-biopsies/${id}/result`, body).then((r) => r.data),
  recordNotified: (id: string, body: { patient_informed_on: string; patient_informed_how: InformedHow }) =>
    api.post<Biopsy>(`/derm-biopsies/${id}/notified`, body).then((r) => r.data),
  cancelBiopsy: (id: string, reason: string) => api.post<Biopsy>(`/derm-biopsies/${id}/cancel`, { reason }).then((r) => r.data),
  settings: (procedureId: string) => api.get<DermSettings | null>(`/procedures/${procedureId}/derm-settings`).then((r) => r.data),
  saveSettings: (procedureId: string, body: { kind: SettingsKind; settings: Record<string, string | number | null>; lesion_ids?: string[] }) =>
    api.put<DermSettings>(`/procedures/${procedureId}/derm-settings`, body).then((r) => r.data),
  consents: (patientId: string) => api.get<Consent[]>(`/patients/${patientId}/photo-consents`).then((r) => r.data),
  recordConsent: (patientId: string, body: { clinical_record: boolean; teaching: boolean; publication: boolean; consented_on: string; signed_document_id?: string | null }) =>
    api.post<Consent>(`/patients/${patientId}/photo-consents`, body).then((r) => r.data),
  withdrawConsent: (id: string, withdrawn_on: string) => api.post<Consent>(`/derm-photo-consents/${id}/withdraw`, { withdrawn_on }).then((r) => r.data),
};
