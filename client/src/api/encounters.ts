import api from './client';
import type { DentalMaterial, DentalProcedureKind, ToothConditionType, ToothStatus } from './dental';
import type { VisitCategory } from './appointments';
import type { NoChargeReason, VisitBillingState } from './invoices';

export type EncounterStatus = 'in_progress' | 'completed' | 'cancelled';
export type DiagnosisType = 'primary' | 'secondary';
/** 017 (spec §9 v1.10): what a visit finding records. */
export type FindingKind = 'diagnosis' | 'symptom' | 'sign' | 'chronic_condition';
export type DiagnosisCertainty = 'suspected' | 'provisional' | 'confirmed';
export type DiagnosisSeverity = 'mild' | 'moderate' | 'severe';
/** 021 US7 (MVP v1.16 §9): the side of a finding without teeth. */
export type FindingLaterality = 'left' | 'right' | 'bilateral' | 'unspecified';
export type ProcedureStatus = 'completed' | 'cancelled';
export type ProcedureExecutionProgress = 'completed' | 'partial' | 'not_started';

export const ENCOUNTER_STATUSES: EncounterStatus[] = ['in_progress', 'completed', 'cancelled'];
export const FINDING_LATERALITIES: FindingLaterality[] = ['left', 'right', 'bilateral', 'unspecified'];
export const FINDING_KINDS: FindingKind[] = ['diagnosis', 'symptom', 'sign', 'chronic_condition'];
export const DIAGNOSIS_CERTAINTIES: DiagnosisCertainty[] = ['suspected', 'provisional', 'confirmed'];
export const DIAGNOSIS_TYPES: DiagnosisType[] = ['primary', 'secondary'];
export const DIAGNOSIS_SEVERITIES: DiagnosisSeverity[] = ['mild', 'moderate', 'severe'];
export const TOOTH_SURFACES = ['M', 'O', 'D', 'B', 'L', 'I'] as const;

export interface PatientAlerts {
  allergies: string | null;
  chronic_conditions: string | null;
  current_medications: string | null;
  /** MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01): the patient's medical notes, trimmed; `null` without any. */
  medical_notes?: string | null;
  no_show_flag: boolean;
}

export interface EncounterPatient {
  id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  /** 021 smoke walk 1: the patient strip names the patient in Arabic in the Arabic interface. */
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  date_of_birth: string | null;
  gender: string | null;
  phone: string;
  alerts: PatientAlerts;
}

export interface Diagnosis {
  updated_at?: string;
  /** Audit C4-18: who recorded it (null on a record from before the author was kept). */
  recorder?: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null;
  id: string;
  encounter_id: string;
  patient_id: string;
  name: string;
  code: string | null;
  name_ar: string | null;
  kind: FindingKind;
  /** Diagnoses only; null for the other kinds. */
  type: DiagnosisType | null;
  /** Diagnoses only; null for other kinds and for diagnoses recorded before v1.10. */
  certainty: DiagnosisCertainty | null;
  catalog_item_id: string | null;
  /** The catalogue entry's chart mapping (drives *Add to chart*); null for free text. */
  catalog_item: { dental_condition: ToothConditionType | null; tooth_status: ToothStatus | null } | null;
  tooth_numbers: number[];
  /** 021 US7: only on a finding without teeth; absent on findings read before 021. */
  laterality?: FindingLaterality | null;
  severity: DiagnosisSeverity | null;
  description: string | null;
  notes: string | null;
  created_at: string;
}

/** 051 (MVP v1.49 §9 rule 26): what a service shows of its diagnosis (*Linked to*). */
export interface LinkedDiagnosis {
  id: string;
  code: string | null;
  name: string;
  name_ar: string | null;
  encounter_id: string;
}

/** 051 (rule 26): a diagnosis of the patient's other visits a service of an open visit may name (newest first). */
export interface EarlierDiagnosis {
  id: string;
  code: string | null;
  name: string;
  name_ar: string | null;
  tooth_numbers: number[];
  encounter_id: string;
  encounter_number: string;
  encounter_date: string;
}

export interface Procedure {
  execution_progress?: ProcedureExecutionProgress;
  updated_at?: string;
  id: string;
  encounter_id: string;
  patient_id: string;
  service_id: string | null;
  provider: { id: string; first_name: string; last_name: string };
  name: string;
  description: string | null;
  tooth_number: number | null;
  tooth_surface: string[] | null;
  quantity: number;
  unit_price: string;
  discount: string;
  total_price: string;
  status: ProcedureStatus;
  treatment_plan_id: string | null;
  planned_procedure_id: string | null;
  /** 051 (MVP v1.49 §9 rule 26): the diagnosis the service treats — absent on answers from before 051. */
  diagnosis_id?: string | null;
  diagnosis?: LinkedDiagnosis | null;
  /** 058 (MVP v1.58): the additional cost this emergency work belongs to - not billable until it is approved. */
  additional_cost_request_id?: string | null;
  additional_cost_request?: { id: string; status: string } | null;
  notes: string | null;
  performed_at: string;
  dental: {
    tooth_procedure_id: string;
    kind: DentalProcedureKind;
    /** Free text: rows recorded before 021, and kind `other`. */
    material: string | null;
    /** 021 US6 (MVP v1.16 §10 rule 15) — absent on answers from before 021. */
    material_code?: DentalMaterial | null;
    parapulpal_pin?: boolean;
    covered_teeth?: number[];
    shade: string | null;
    notes: string | null;
  } | null;
  /** 021 US6 (§10 rule 19): translation keys of contradictions the save went through with. */
  warnings?: string[];
}

export interface EncounterListItem {
  id: string;
  encounter_number: string;
  encounter_date: string;
  status: EncounterStatus;
  chief_complaint: string | null;
  follow_up_needed: boolean;
  follow_up_date: string | null;
  patient: { id: string; patient_number: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null };
  provider: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null };
  appointment: { id: string; appointment_number: string } | null;
  counts: { diagnoses: number; procedures: number };
  /** The row may offer the medical rest recommendation action (only included for Visit Documents readers). */
  rest_available?: boolean;
  /** v1.63.15 (MVP §9 rule 32): with `summary: true` - the live diagnosis names in the reader's language and a short excerpt of the notes (null unless the reader may read this visit's notes). */
  summary?: { excerpt: string | null; diagnoses: string[] };
  /** 046 (MVP v1.44 §9 rule 25): the latest reopen of the completed visit — *Edited after completion*. */
  reopened_at?: string | null;
  /** Audit T2-4 (D21): why the visit was reopened. */
  reopen_reason?: string | null;
  reopened_by_user?: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null;
  created_at: string;
  updated_at: string;
}

export interface EncounterDetail {
  id: string;
  /** Provider write authority when the server is enforcing episode responsibility. */
  episode_can_edit?: boolean;
  /** Audit CLN-04: the visit's version - a write names it as `expected_updated_at`. */
  updated_at?: string;
  encounter_number: string;
  encounter_date: string;
  start_time: string;
  end_time: string | null;
  status: EncounterStatus;
  chief_complaint: string | null;
  clinical_notes: string | null;
  examination_notes: string | null;
  /** 056: the open treatment plan this visit is a session of. */
  treatment_plan_id?: string | null;
  follow_up_needed: boolean;
  follow_up_date: string | null;
  follow_up_notes: string | null;
  cancel_reason: string | null;
  /** 021 US20 (MVP v1.16 §9 rule 23): fixed when the visit started. */
  visit_category?: VisitCategory;
  /** 021 US20 (§9 rule 24): *Treatment finished* — who and when. */
  case_closed?: boolean;
  case_closed_at?: string | null;
  case_closed_by?: string | null;
  /** 046 (MVP v1.44 §9 rule 25): the latest reopen of the completed visit — *Edited after completion* (its appointment stays Completed). */
  reopened_at?: string | null;
  reopened_by?: string | null;
  reopen_reason?: string | null;
  reopened_by_user?: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null;
  /** #538: the visit was closed with nothing recorded - why, by whom and when (absent on a visit that recorded work). */
  closed_empty_reason?: string | null;
  closed_empty_by?: string | null;
  closed_empty_at?: string | null;
  /** #538: what the completion counts as work besides the notes and findings - prescriptions written, chart work recorded. */
  counts?: { prescriptions: number; chart_work: number };
  patient: EncounterPatient;
  provider: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null; is_provider: boolean };
  appointment: { id: string; appointment_number: string; status: string; date: string; start_time: string; unpaid_admission_reason?: string | null } | null;
  diagnoses: Diagnosis[];
  procedures: Procedure[];
  /** e.g. `appointment.walk_in_overlap` (021: a walk-in visit's appointment overlaps the provider's bookings). */
  warnings?: string[];
  /** 022: the draft invoice the completion made (only in the completion response, when billing created or found one). */
  invoice_id?: string;
  /**
   * MVP v1.17 §12 rule 27 (revised 2026-10-08): why the completed visit has no invoice (`free_follow_up`, `covered_by_plan` —
   * set by billing — or `waived`, with its note). Absent on answers from before the change.
   */
  no_charge_reason?: NoChargeReason | null;
  no_charge_note?: string | null;
  no_charge_by?: string | null;
  no_charge_at?: string | null;
  /** Rule 27: only in the completion response — the billing state the completion left. */
  billing_state?: VisitBillingState;
  /** 051 (MVP v1.49 §9 rule 26): the clinic requires a diagnosis on every new service (on the detail answer). */
  services_need_diagnosis?: boolean;
  /** v1.63.10 (MVP §9 rule 31): the clinic requires the consultation record before any new service, and what this visit still lacks (on the detail answer). */
  services_need_record?: boolean;
  missing_for_services?: Array<'complaint' | 'signs_symptoms' | 'diagnosis'>;
  /** 051 (rule 26): an open visit's earlier diagnoses within the reader's scope (empty otherwise; on the detail answer). */
  earlier_diagnoses?: EarlierDiagnosis[];
}

export interface ListResult {
  items: EncounterListItem[];
  total: number;
  skip: number;
  take: number;
}

export interface ListQuery {
  patient_id?: string;
  provider_id?: string;
  status?: EncounterStatus;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
  /** v1.63.15: add `summary` to each row. */
  summary?: boolean;
}

export interface CreateInput {
  appointment_id?: string;
  patient_id?: string;
  /** 021 (MVP v1.16 §9 rule 1): the type of a walk-in visit's appointment — emergency when omitted. */
  appointment_type?: 'new' | 'follow_up' | 'emergency' | 'consultation';
  chief_complaint?: string;
  clinical_notes?: string;
  examination_notes?: string;
}

export interface UpdateInput {
  /** Audit CLN-04: the `updated_at` of the visit as it was read - a visit changed since answers 409 (reload it). */
  expected_updated_at?: string;
  chief_complaint?: string;
  clinical_notes?: string;
  examination_notes?: string;
  follow_up_needed?: boolean;
  follow_up_date?: string | null;
  follow_up_notes?: string;
  provider_id?: string;
}

export interface DiagnosisInput {
  /** Audit CLN-04: the `updated_at` of the record as it was read - a record changed since answers 409 (reload it). */
  expected_updated_at?: string;
  /** Required unless `catalog_item_id` is given (the server then copies code and names). */
  name?: string;
  code?: string;
  name_ar?: string;
  /** Create only. */
  kind?: FindingKind;
  /** Create only. */
  catalog_item_id?: string;
  type?: DiagnosisType;
  certainty?: DiagnosisCertainty;
  tooth_numbers?: number[];
  /** 021 US7: refused (422) together with teeth; null clears it. */
  laterality?: FindingLaterality | null;
  severity?: DiagnosisSeverity;
  description?: string;
  notes?: string;
}

export interface ProcedureInput {
  /** Audit CLN-04: the `updated_at` of the record as it was read - a record changed since answers 409 (reload it). */
  expected_updated_at?: string;
  service_id?: string;
  name?: string;
  description?: string;
  tooth_number?: number | null;
  tooth_surface?: string[];
  quantity?: number;
  unit_price?: number | string;
  discount?: number | string;
  treatment_plan_id?: string | null;
  planned_procedure_id?: string | null;
  /** 051 (MVP v1.49 §9 rule 26): the diagnosis the service treats; null clears it (refused while the clinic requires one). */
  diagnosis_id?: string | null;
  notes?: string;
  status?: ProcedureStatus;
  provider_id?: string;
  dental?: {
    kind?: DentalProcedureKind;
    material?: string;
    /** 021 US6: allowed per kind (components/dental/rules.ts `materialsFor`). */
    material_code?: DentalMaterial | null;
    parapulpal_pin?: boolean;
    covered_teeth?: number[];
    shade?: string;
    notes?: string;
    resolves_condition_ids?: string[];
  };
}

const clean = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));
const asRecord = (q: object): Record<string, unknown> => q as Record<string, unknown>;

export const list = async (q: ListQuery = {}): Promise<ListResult> => (await api.get<ListResult>('/encounters', { params: clean(asRecord(q)) })).data;

export const get = async (id: string): Promise<EncounterDetail> => (await api.get<EncounterDetail>(`/encounters/${id}`)).data;

export const create = async (input: CreateInput): Promise<EncounterDetail> => (await api.post<EncounterDetail>('/encounters', input)).data;

export const update = async (id: string, input: UpdateInput): Promise<EncounterDetail> => (await api.put<EncounterDetail>(`/encounters/${id}`, input)).data;

/** 021 (MVP v1.16 §9 rule 20): only the follow-up — allowed on an in-progress and a completed visit. */
export interface FollowUpInput {
  /** Audit CLN-04: the `updated_at` of the visit as it was read - a visit changed since answers 409 (reload it). */
  expected_updated_at?: string;
  follow_up_needed?: boolean;
  follow_up_date?: string | null;
  follow_up_notes?: string | null;
}

export const updateFollowUp = async (id: string, input: FollowUpInput): Promise<EncounterDetail> =>
  (await api.put<EncounterDetail>(`/encounters/${id}/follow-up`, input)).data;

/** 021 US20 (MVP v1.16 §9 rule 24): set or clear *Treatment finished* on an in-progress or completed visit. */
/** 056 (MVP v1.56 §9): link the open visit to an open treatment plan of its patient (a session of it), or unlink with `null`. */
export const setTreatmentPlan = async (id: string, treatment_plan_id: string | null, expected_updated_at?: string): Promise<EncounterDetail> =>
  (await api.put<EncounterDetail>(`/encounters/${id}/treatment-plan`, { treatment_plan_id, expected_updated_at })).data;

/**
 * Owner review 2026-10-31 (MVP v1.56 §9 rule 23): the doctor decides what a *pending classification* visit is - a session of an open
 * plan of the patient, or a consultation (the follow-up rules then decide new or follow-up).
 */
export const classify = async (id: string, body: { as: 'treatment_session'; treatment_plan_id: string } | { as: 'consultation' }): Promise<EncounterDetail> =>
  (await api.put<EncounterDetail>(`/encounters/${id}/classification`, body)).data;

export const setCase = async (id: string, closed: boolean, expected_updated_at?: string): Promise<EncounterDetail> =>
  (await api.put<EncounterDetail>(`/encounters/${id}/case`, { closed, expected_updated_at })).data;

/** #538: closes the visit. `reason` is what an empty visit is closed with - the server asks for it (a field error on `reason`)
 * when the visit has nothing recorded. A visit with work closes without one, exactly as before. */
export const complete = async (id: string, reason?: string): Promise<EncounterDetail> =>
  (await api.post<EncounterDetail>(`/encounters/${id}/complete`, reason ? { reason } : {})).data;

export const cancel = async (id: string, reason: string): Promise<EncounterDetail> => (await api.post<EncounterDetail>(`/encounters/${id}/cancel`, { reason })).data;

/** Audit T2-4 (D21): a completed visit is reopened for a stated reason (3-300 characters), shown with *Edited after completion*. */
export const reopen = async (id: string, reason: string): Promise<EncounterDetail> => (await api.post<EncounterDetail>(`/encounters/${id}/reopen`, { reason })).data;

/**
 * 079 #146 (T127): `idempotencyKey` names the submission - a retry after a lost answer replays the finding it recorded instead of recording
 * it twice, and the same key with different details is refused (409).
 */
export const addDiagnosis = async (encounterId: string, input: DiagnosisInput, idempotencyKey?: string): Promise<Diagnosis> =>
  (await api.post<Diagnosis>(`/encounters/${encounterId}/diagnoses`, input, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined)).data;

export const updateDiagnosis = async (id: string, input: Partial<DiagnosisInput>): Promise<Diagnosis> =>
  (await api.put<Diagnosis>(`/diagnoses/${id}`, input)).data;

export const removeDiagnosis = async (id: string): Promise<{ id: string }> => (await api.delete<{ id: string }>(`/diagnoses/${id}`)).data;

export const removeProcedure = async (id: string, expected_updated_at?: string) =>
  (await api.post<{ id: string; encounter_id: string }>(`/procedures/${id}/remove`, { expected_updated_at })).data;

/** 021 US8 (MVP v1.16 §9 rule 22): a coded finding the chart suggests for a tooth the visit touched — rule key, tooth, and
 * the organisation's active catalogue entry for the code. */
export interface FindingSuggestion {
  rule_key: string;
  tooth_number: number;
  catalog_item: { id: string; code: string; name: string; name_ar: string; kind: FindingKind };
}

export interface FindingSuggestionDismissal {
  id: string;
  encounter_id: string;
  rule_key: string;
  tooth_number: number;
  dismissed_by: string;
  created_at: string;
}

/** Empty for a visit that is not in progress. Needs Encounters Read and Dental Chart Read. */
export const findingSuggestions = async (encounterId: string): Promise<FindingSuggestion[]> =>
  (await api.get<FindingSuggestion[]>(`/encounters/${encounterId}/finding-suggestions`)).data;

/** Not offered again on this visit (idempotent). Needs the grant that writes the suggested finding's kind. */
export const dismissFindingSuggestion = async (encounterId: string, body: { rule_key: string; tooth_number: number }): Promise<FindingSuggestionDismissal> =>
  (await api.post<FindingSuggestionDismissal>(`/encounters/${encounterId}/finding-suggestions/dismiss`, body)).data;

/**
 * 079 #146 (T127): `idempotencyKey` names the submission. A retry after a lost answer carries the same key, so the line is replayed
 * instead of billed twice; the same key with different details is refused (409).
 */
export const addProcedure = async (encounterId: string, input: ProcedureInput, idempotencyKey?: string): Promise<Procedure> =>
  (await api.post<Procedure>(`/encounters/${encounterId}/procedures`, input, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined)).data;

export const updateProcedure = async (id: string, input: Partial<ProcedureInput> & { execution_progress?: ProcedureExecutionProgress }): Promise<Procedure> =>
  (await api.put<Procedure>(`/procedures/${id}`, input)).data;
