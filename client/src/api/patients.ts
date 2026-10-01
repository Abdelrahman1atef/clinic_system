import api from './client';
import type { ToothConditionType } from './dental';
import type { Intake } from './intake';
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

export interface Patient {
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
  chronic_conditions?: string[];
  current_medications?: string[];
  tags?: string[];
  last_visit_date?: string | null;
  no_show_count?: number;
  no_show_flag?: boolean;
  status: PatientStatus;
  appointments?: Appointment[];
  possible_duplicates?: DuplicateMatch[];
}

export interface DuplicateMatch {
  id: string;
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
}

/** Spec §7 update (013 B008-2): every registration field except the branch; `null` clears an optional one. */
export type UpdatePatientInput = {
  [K in Exclude<keyof CreatePatientInput, 'branch_id'>]?: CreatePatientInput[K] | null;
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
  perio?: SummaryPerio | null;
  active_plans?: SummaryPlan[] | null;
  recent_documents?: SummaryDocument[] | null;
  intake?: Intake | null;
}

export interface Balance {
  total_billed: number;
  total_paid: number;
  outstanding: number;
  currency: string | null;
  pending_module: string | null;
}

export const list = async (params: { branch_id?: string; skip?: number; take?: number } = {}): Promise<Patient[]> =>
  (await api.get<Patient[]>('/patients', { params })).data;

export const search = async (q: string, branch_id?: string): Promise<Patient[]> =>
  (await api.get<Patient[]>('/patients/search', { params: { q, branch_id } })).data;

export const advancedSearch = async (input: AdvancedSearchInput): Promise<Page<Patient>> =>
  (await api.post<Page<Patient>>('/patients/search', input)).data;

export const duplicates = async (input: { phone: string; first_name: string; last_name: string }): Promise<DuplicateMatch[]> =>
  (await api.get<DuplicateMatch[]>('/patients/duplicates', { params: input })).data;

export const get = async (id: string): Promise<Patient> => (await api.get<Patient>(`/patients/${id}`)).data;

export const create = async (input: CreatePatientInput): Promise<Patient> =>
  (await api.post<Patient>('/patients', input)).data;

export const update = async (id: string, input: UpdatePatientInput): Promise<Patient> =>
  (await api.put<Patient>(`/patients/${id}`, input)).data;

export const remove = async (id: string): Promise<Patient> => (await api.delete<Patient>(`/patients/${id}`)).data;

export const summary = async (id: string): Promise<PatientSummary> => (await api.get<PatientSummary>(`/patients/${id}/summary`)).data;

export const timeline = async (id: string, params: TimelineQuery = {}): Promise<Timeline> =>
  (
    await api.get<Timeline>(`/patients/${id}/timeline`, {
      params: { types: params.types?.length ? params.types.join(',') : undefined, before: params.before, limit: params.limit },
    })
  ).data;

export const appointments = async (id: string, params: { skip?: number; take?: number } = {}): Promise<Page<Appointment>> =>
  (await api.get<Page<Appointment>>(`/patients/${id}/appointments`, { params })).data;

export const balance = async (id: string): Promise<Balance> => (await api.get<Balance>(`/patients/${id}/balance`)).data;
