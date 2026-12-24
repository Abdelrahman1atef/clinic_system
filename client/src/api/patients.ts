import api from './client';
import type { ToothCondition, ToothConditionType } from './dental';
import type { Intake } from './intake';
import type { Coverage, FileType } from './coverage';
import type { PerioSummaryFigures } from './perio';

export interface Appointment {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  type: string;
  status: string;
}

export type PatientStatus = 'active' | 'inactive' | 'deceased';
export type Gender = 'male' | 'female' | 'other';
export type ReferralSource = 'walk_in' | 'social_media' | 'referral' | 'insurance' | 'advertising' | 'other';
export type BloodType = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';
/** 053 phase 1b (MVP v1.51 §7, §28 RX21). */
export type AllergyStatus = 'unknown' | 'none_known' | 'listed';
export type PregnancyStatus = 'pregnant' | 'breastfeeding';

/** 053 phase 1b (MVP v1.51 §28 RX20): the hub's summary key `prescriptions`. */
export interface SummaryPrescriptions {
  recent: {
    id: string;
    number: string | null;
    status: 'issued' | 'cancelled';
    issued_at: string | null;
    encounter_id: string;
    prescriber: { name: string; name_ar: string | null };
    items: { generic_name: string; strength: string | null; form: string }[];
  }[];
  on_course: { number: string; generic_name: string; ends_on: string }[];
  /** Where *Repeat* puts the new draft — `null` when the reader has no open visit to prescribe in. */
  open_visit: { id: string; encounter_number: string } | null;
}

/** 037 (MVP v1.33 §7 rule 13): national ID, Iqama, passport or border number. */
export type NationalIdType = 'national_id' | 'iqama' | 'passport' | 'border_number';

export interface Patient {
  updated_at?: string;
  id: string;
  patient_number: string;
  first_name: string;
  middle_name?: string | null;
  middle_name_ar?: string | null;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  phone: string;
  phone_secondary?: string | null;
  whatsapp_number?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  date_of_birth?: string | null;
  gender?: Gender | null;
  national_id?: string | null;
  /** 037 (MVP v1.33 §7 rule 13): the document the ID number is from. */
  national_id_type?: NationalIdType | null;
  /** 021 US18 (MVP v1.16 §7): ISO 3166-1 alpha-2 code — named through `utils/countries`. */
  nationality?: string | null;
  /** 021 US18 (§7 rule 12): where the photo is read (Patients Read), or `null` without one. */
  photo_url?: string | null;
  /** 021 US21 (§7 rule 14): worked out from the date of birth, never stored. */
  age?: number | null;
  blood_type?: BloodType | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  emergency_contact_relation?: string | null;
  preferred_language?: 'en' | 'ar' | null;
  occupation?: string | null;
  referral_source?: ReferralSource | null;
  referred_by_patient_id?: string | null;
  medical_notes?: string | null;
  allergies?: string[];
  /** 053 phase 1b (MVP v1.51 §7, §28 RX21): `listed` whenever allergies exist, `none_known` when the patient said so. */
  allergy_status?: AllergyStatus;
  /** 053 phase 1b (RX21): a female patient's pregnancy flag, the day it was recorded and the expected due date. */
  pregnancy_status?: PregnancyStatus | null;
  pregnancy_status_on?: string | null;
  pregnancy_due_on?: string | null;
  chronic_conditions?: string[];
  current_medications?: string[];
  tags?: string[];
  last_visit_date?: string | null;
  no_show_count?: number;
  no_show_flag?: boolean;
  status: PatientStatus;
  appointments?: Appointment[];
  possible_duplicates?: DuplicateMatch[];
  /** 026 (D21, FR-048): the clinic's old file number, kept and searchable. */
  previous_file_number?: string | null;
  /** 026 (D21, FR-048a): no date of birth or no gender. */
  details_incomplete?: boolean;
}

export interface DuplicateMatch {
  id: string;
  /** Audit CLN-09: why the file was offered - the phone and name, the national ID, or the Arabic name and date of birth. */
  matched_on?: ('phone_name' | 'national_id' | 'name_ar_dob')[];
  patient_number: string;
  first_name: string;
  last_name: string;
  phone: string;
  status: PatientStatus;
  date_of_birth?: string | null;
}

export interface CreatePatientInput {
  branch_id: string;
  first_name: string;
  middle_name?: string;
  middle_name_ar?: string;
  last_name: string;
  first_name_ar?: string;
  last_name_ar?: string;
  phone: string;
  phone_secondary?: string;
  whatsapp_number?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  date_of_birth?: string;
  gender?: Gender;
  national_id?: string;
  national_id_type?: NationalIdType | null;
  /** 021 US18: a code of the country list (422 otherwise). */
  nationality?: string;
  blood_type?: BloodType;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  emergency_contact_relation?: string;
  preferred_language?: 'en' | 'ar';
  occupation?: string;
  referral_source?: ReferralSource;
  medical_notes?: string;
  allergies?: string[];
  chronic_conditions?: string[];
  current_medications?: string[];
  tags?: string[];
  /** 026 (D21, FR-048): the clinic's old file number, kept and searchable — trimmed, ≤ 50. */
  previous_file_number?: string;
  /** 053 phase 1b (RX21): *No known allergies* (`none_known`); the server keeps `listed` / `unknown` in step with the list. */
  allergy_status?: AllergyStatus;
  /** 053 phase 1b (RX21): female patients only; the day defaults to the clinic's today. */
  pregnancy_status?: PregnancyStatus | null;
  pregnancy_status_on?: string | null;
  pregnancy_due_on?: string | null;
}

/** Spec §7 update (013 B008-2): every registration field except the branch; `null` clears an optional one. */
export type UpdatePatientInput = {
  [K in Exclude<keyof CreatePatientInput, 'branch_id'>]?: CreatePatientInput[K] | null;
} & {
  /** Audit C4-27: the version of the patient file as it was read - a file changed since answers 409 (reload it). */
  expected_updated_at?: string;
};

export interface AdvancedSearchInput {
  branch_id?: string;
  q?: string;
  tags?: string[];
  gender?: Gender;
  /** A status, or `all` (013 B008-4); omitted means active. */
  status?: PatientStatus | 'all';
  city?: string;
  referral_source?: ReferralSource;
  min_age?: number;
  max_age?: number;
  /** 021 US21 (§7 rule 14, R36): */
  nationality?: string;
  file_type?: FileType;
  insurance_company_id?: string;
  /** `YYYY-MM-DD`. */
  last_visit_from?: string;
  last_visit_to?: string;
  skip?: number;
  take?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  skip: number;
  take: number;
}

export interface TimelineItemData {
  id: string;
  type: string;
  date: string;
  title_key: string;
  title_params?: Record<string, unknown>;
  status: string;
  description?: string | null;
  actor?: { id: string; name: string } | null;
  ref?: { entity_type: string; id: string } | null;
  /** 046 (MVP v1.44 §9 rule 25): a completed visit reopened later — who and when. */
  edited?: { at: string; by: { id: string; name: string } | null; reason?: string | null } | null;
  /** #538: a visit closed with nothing recorded — when, and why. */
  closed_empty?: { at: string; reason: string } | null;
}

/** MVP v1.16 §7 rule 11 (021 research R5): cursor paging — `next_cursor` is null on the last page. */
export interface Timeline {
  items: TimelineItemData[];
  types: string[];
  next_cursor: string | null;
}

export interface TimelineQuery {
  types?: string[];
  /** The `next_cursor` of the previous page. */
  before?: string;
  /** 1–100, default 50 on the server. */
  limit?: number;
}

// ---- 021 patient hub summary (MVP v1.16 §7 rule 8) -------------------------------------------------------

export interface SummaryPerson {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface SummaryAppointment {
  id: string;
  appointment_number: string;
  date: string;
  start_time: string;
  end_time: string;
  type: string;
  status: string;
  provider: SummaryPerson;
}

export interface SummaryEncounter {
  id: string;
  encounter_number: string;
  date: string;
  status: string;
  chief_complaint: string | null;
  provider: SummaryPerson;
  findings_count: number;
  procedures_count: number;
}

export interface SummaryFinding {
  id: string;
  name: string;
  name_ar: string | null;
  code: string | null;
  certainty: 'suspected' | 'provisional';
  tooth_numbers: number[];
  /** 021 US7: the side of a finding without teeth. */
  laterality?: 'left' | 'right' | 'bilateral' | 'unspecified' | null;
  encounter_id: string;
  created_at: string;
}

export interface SummaryPerioExam {
  id: string;
  exam_date: string;
  examiner: SummaryPerson;
  summary: PerioSummaryFigures | null;
}

/** The periodontal assessment of the last exam — filled once 021 US11 ships; null until then. */
export interface SummaryPerioAssessment {
  status: string;
  stage: string | null;
  grade: string | null;
  extent: string | null;
  next_recall_date: string | null;
}

export interface SummaryPerio {
  last_exam: SummaryPerioExam;
  previous_exam: SummaryPerioExam | null;
  assessment: SummaryPerioAssessment | null;
}

export interface SummaryPlan {
  id: string;
  plan_number: string;
  title: string;
  status: string;
  completed_items: number;
  total_items: number;
}

export interface SummaryDocument {
  id: string;
  title: string | null;
  file_name: string;
  category: string;
  mime_type: string;
  created_at: string;
}

/**
 * `GET /patients/:id/summary`: the hub's header and Overview in one read. A part is absent when the user may not
 * read it (§20) and null (an empty list for lists) when there is nothing.
 */
export interface PatientSummary {
  patient: Patient;
  next_appointment?: SummaryAppointment | null;
  upcoming_appointments?: SummaryAppointment[] | null;
  recent_encounters?: SummaryEncounter[] | null;
  open_findings?: SummaryFinding[] | null;
  conditions_by_type?: Partial<Record<ToothConditionType, number>> | null;
  /** 021 US2: the teeth behind each count, in chart order — each opens its tooth history. */
  condition_teeth?: Partial<Record<ToothConditionType, number[]>> | null;
  perio?: SummaryPerio | null;
  /** 038 (MVP v1.34 §27.3 DM9): the skin record's counts — absent without Dermatology Read or without lesions. */
  skin?: { active: number; flagged: number; open_biopsies: number } | null;
  active_plans?: SummaryPlan[] | null;
  recent_documents?: SummaryDocument[] | null;
  intake?: Intake | null;
  /** 021 US19: the current coverage (the header's file-type chip); `null` = cash. */
  coverage?: Coverage | null;
  /** 022 US5: the balance (the header's chip and the Overview card); absent without Invoices Read. */
  balance?: Balance | null;
  /** 053 phase 1b (RX20): *Recent prescriptions* and the *On course* chip — absent without Prescriptions Read, `null` with none. */
  prescriptions?: SummaryPrescriptions | null;
}

// ---- 021 tooth history (MVP v1.16 §7 rule 10) ------------------------------------------------------------

export type ToothHistoryKind = 'status' | 'conditions' | 'procedures' | 'findings' | 'plans' | 'perio' | 'documents';
export type ToothTrend = 'improved' | 'stable' | 'worse';

export interface ToothHistorySource {
  /** `tooth` and `tooth_condition` have no page of their own; the others are where the entry links to. */
  type: 'tooth' | 'tooth_condition' | 'encounter' | 'treatment_plan' | 'perio_exam' | 'document';
  id: string;
  /** The visit or plan number, when the source has one. */
  number?: string | null;
}

interface HistoryEntryOf<K extends ToothHistoryKind, D> {
  kind: K;
  occurred_at: string;
  source: ToothHistorySource;
  /** Perio entries: the change since the tooth's reading in the exam before (null for the first). */
  trend?: ToothTrend | null;
  /** `tooth_number` is the tooth the record is about — a primary tooth's records show in its successor's history. */
  data: D & { tooth_number: number };
}

export type ToothHistoryEntry =
  | HistoryEntryOf<'status', { changes: Record<string, { before: unknown; after: unknown }>; by: SummaryPerson | null }>
  | HistoryEntryOf<'conditions', {
      condition_id: string; event: 'recorded' | 'status_changed'; condition: ToothConditionType; surfaces: string[]; severity: string; status: string;
      description: string | null; from?: string | null; to?: string;
    } & Pick<ToothCondition, 'detail' | 'lesion_type' | 'surface_details' | 'secondary' | 'under_crown'>>
  | HistoryEntryOf<'procedures', {
      procedure_id: string; name: string; kind: string; surfaces: string[]; material: string | null; shade: string | null; status: string;
      provider: SummaryPerson | null; covered: boolean;
      /** 021 US6: the listed material, the pin, the teeth spanning work covers. */
      material_code?: string | null; parapulpal_pin?: boolean; covered_teeth?: number[];
    }>
  | HistoryEntryOf<'findings', {
      finding_id: string; finding_kind: string; name: string; name_ar: string | null; code: string | null; certainty: string | null; tooth_numbers: number[];
      encounter_status: string;
    }>
  | HistoryEntryOf<'plans', {
      item_id: string; name: string; dental_kind: string | null; surfaces: string[]; status: string; scheduled_date: string | null; completed_date: string | null;
      plan_title: string; plan_status: string;
    }>
  | HistoryEntryOf<'perio', {
      exam_date: string; implant: boolean; max_pd: number | null; measured_sites: number; bleeding_sites: number; suppuration_sites: number;
      mobility: number | null; furcation: number | null; max_recession: number | null;
      previous: { exam_id: string; exam_date: string; max_pd: number | null; bleeding_sites: number } | null;
    }>
  | HistoryEntryOf<'documents', {
      title: string | null; file_name: string; category: string; mime_type: string; is_private: boolean; archived: boolean; tooth_numbers: number[];
    }>;

/** `GET /patients/:id/teeth/:toothNumber/history` — `kinds` are those the user may read (and filter by). */
export interface ToothHistory {
  tooth_number: number;
  kinds: ToothHistoryKind[];
  entries: ToothHistoryEntry[];
}

/**
 * 022 US5 (MVP v1.17 §12 rule 24): what a patient owes, as 2-decimal strings — billed, paid, credits, still outstanding
 * and what the insurers still owe. `GET /patients/:id/balance` and the hub summary's `balance` (Invoices Read).
 */
export interface Balance {
  billed: string;
  paid: string;
  credits: string;
  /** The positive patient balances (what the patient still owes). */
  outstanding: string;
  /** What the clinic owes the patient back — the negative balances (MVP §12 rule 20: a credit note on a share already paid), positive. */
  credit_due: string;
  insurer_pending: string;
  currency: string | null;
}

export const list = async (params: { branch_id?: string; skip?: number; take?: number } = {}): Promise<Patient[]> =>
  (await api.get<Patient[]>('/patients', { params })).data;

export const search = async (q: string, branch_id?: string): Promise<Patient[]> =>
  (await api.get<Patient[]>('/patients/search', { params: { q, branch_id } })).data;

export const advancedSearch = async (input: AdvancedSearchInput): Promise<Page<Patient>> =>
  (await api.post<Page<Patient>>('/patients/search', input)).data;

export const listTags = async (): Promise<string[]> => (await api.get<string[]>('/patients/tags')).data;

export const duplicates = async (input: { phone: string; first_name: string; last_name: string; national_id?: string; first_name_ar?: string; last_name_ar?: string; date_of_birth?: string }): Promise<DuplicateMatch[]> =>
  (await api.get<DuplicateMatch[]>('/patients/duplicates', { params: input })).data;

export const get = async (id: string): Promise<Patient> => (await api.get<Patient>(`/patients/${id}`)).data;

export const create = async (input: CreatePatientInput): Promise<Patient> =>
  (await api.post<Patient>('/patients', input)).data;

export const update = async (id: string, input: UpdatePatientInput): Promise<Patient> =>
  (await api.put<Patient>(`/patients/${id}`, input)).data;

/** 021 US18 (MVP v1.16 §7 rule 12, Patients Update): replaces the patient's photo — JPEG or PNG, at most 2 MB. */
export const uploadPhoto = async (id: string, file: File): Promise<Patient> => {
  const form = new FormData();
  form.append('file', file);
  return (await api.post<Patient>(`/patients/${id}/photo`, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
};

export const remove = async (id: string): Promise<Patient> => (await api.delete<Patient>(`/patients/${id}`)).data;

export const summary = async (id: string): Promise<PatientSummary> => (await api.get<PatientSummary>(`/patients/${id}/summary`)).data;

export const timeline = async (id: string, params: TimelineQuery = {}): Promise<Timeline> =>
  (
    await api.get<Timeline>(`/patients/${id}/timeline`, {
      params: { types: params.types?.length ? params.types.join(',') : undefined, before: params.before, limit: params.limit },
    })
  ).data;

/** 021 US2: everything about one tooth (and its primary / permanent counterpart), newest first. */
export const toothHistory = async (id: string, toothNumber: number, params: { kinds?: ToothHistoryKind[] } = {}): Promise<ToothHistory> =>
  (
    await api.get<ToothHistory>(`/patients/${id}/teeth/${toothNumber}/history`, {
      params: { kinds: params.kinds?.length ? params.kinds.join(',') : undefined },
    })
  ).data;

export const appointments = async (id: string, params: { skip?: number; take?: number } = {}): Promise<Page<Appointment>> =>
  (await api.get<Page<Appointment>>(`/patients/${id}/appointments`, { params })).data;

export const balance = async (id: string): Promise<Balance> => (await api.get<Balance>(`/patients/${id}/balance`)).data;
