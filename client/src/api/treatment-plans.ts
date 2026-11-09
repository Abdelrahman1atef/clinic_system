import api from './client';
import type { DentalProcedureKind } from './dental';

export type TreatmentPlanStatus = 'draft' | 'presented' | 'accepted' | 'in_progress' | 'completed' | 'cancelled';
export type TreatmentPhaseStatus = 'pending' | 'in_progress' | 'completed';
export type PlannedProcedureStatus = 'planned' | 'scheduled' | 'completed' | 'cancelled';
export type AcknowledgmentMethod = 'verbal' | 'signed';

export const TREATMENT_PLAN_STATUSES: TreatmentPlanStatus[] = ['draft', 'presented', 'accepted', 'in_progress', 'completed', 'cancelled'];
export const TREATMENT_PHASE_STATUSES: TreatmentPhaseStatus[] = ['pending', 'in_progress', 'completed'];
export const PLANNED_PROCEDURE_STATUSES: PlannedProcedureStatus[] = ['planned', 'scheduled', 'completed', 'cancelled'];
export const ACKNOWLEDGMENT_METHODS: AcknowledgmentMethod[] = ['verbal', 'signed'];

export interface NameRef {
  id: string;
  first_name: string;
  last_name: string;
  /** The Arabic name, when the server sends one (documents in Arabic use it). */
  first_name_ar?: string | null;
  last_name_ar?: string | null;
}

export interface PlanTotals {
  total_estimated: string;
  total_discount: string;
  total_final: string;
}

export interface PlanSummary extends PlanTotals {
  id: string;
  plan_number: string;
  title: string;
  status: TreatmentPlanStatus;
  patient: { id: string; first_name: string; last_name: string; patient_number: string };
  provider: NameRef;
  progress: { completed: number; total: number };
  created_at: string;
  presented_at: string | null;
  accepted_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  amends_plan_id: string | null;
  /** 018: the visit the plan was created from, if any. */
  encounter_id?: string | null;
}

export interface PlannedProcedureView {
  id: string;
  treatment_phase_id: string;
  service_id: string | null;
  service: { id: string; name: string } | null;
  provider_id: string | null;
  provider: NameRef | null;
  tooth_number: number | null;
  tooth_surfaces: string[];
  dental_kind: DentalProcedureKind | null;
  name: string;
  estimated_price: string;
  discount: string;
  final_price: string;
  status: PlannedProcedureStatus;
  scheduled_date: string | null;
  completed_date: string | null;
  procedure: { id: string; encounter_id: string; encounter_number: string } | null;
  notes: string | null;
  sort_order: number;
  source_planned_procedure_id: string | null;
}

export interface TreatmentPhase {
  id: string;
  treatment_plan_id: string;
  phase_number: number;
  name: string;
  description: string | null;
  status: TreatmentPhaseStatus;
  sort_order: number;
  procedures: PlannedProcedureView[];
}

export interface PlanAmendmentRef {
  id: string;
  plan_number: string;
  status: TreatmentPlanStatus;
  accepted_at: string | null;
}

export type PricingMode = 'per_session' | 'fixed_plan';
export type BillingSchedule = 'full' | 'by_phase';

/** 057: the live pricing agreement (`null` on a plan accepted before v1.57 - it reads as per session). */
export interface PlanAgreement {
  id: string;
  version: number;
  pricing_mode: PricingMode;
  agreed_total: string;
  currency: string;
  billing_schedule: BillingSchedule | null;
  phase_amounts: { phase_id: string; amount: string }[] | null;
  accepted_at: string;
  accepted_by: string | null;
}

export type SessionState = 'booked' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';

/** 056: one row of a plan's computed sessions (visits first, then booked ones, then greyed cancelled / no-show). */
export interface PlanSession {
  number: number | null;
  state: SessionState;
  appointment: { id: string; date: string; start_time: string } | null;
  encounter: { id: string; encounter_number: string; status: string } | null;
  provider: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
  procedures: { id: string; name: string; tooth_number: number | null; status: string }[];
}

export interface PlanDetail extends PlanSummary {
  updated_at?: string;
  description: string | null;
  notes: string | null;
  acknowledgment_method: AcknowledgmentMethod | null;
  acknowledgment_note: string | null;
  /** 015: the filed signed form (a consent-form document), when there is one. */
  acknowledgment_document_id?: string | null;
  cancel_reason: string | null;
  /** 056 (MVP v1.56 §11): the doctor's estimate of the plan's visits, the latest reason for changing it, and the computed sessions. */
  expected_session_count?: number | null;
  session_count_reason?: string | null;
  session_count_changed_at?: string | null;
  sessions?: PlanSession[];
  sessions_total?: number | null;
  sessions_done?: number;
  sessions_booked?: number;
  /** 057 (MVP v1.57 §11): how the plan is priced and its live agreement. */
  pricing_mode?: PricingMode;
  agreement?: PlanAgreement | null;
  encounter: { id: string; encounter_number: string } | null;
  amends: PlanAmendmentRef | null;
  amended_by: PlanAmendmentRef | null;
  phases: TreatmentPhase[];
  superseded_items: string[];
  /** Present only on the accept response, when this amendment supersedes items completed on the
   * original after the copy was made (research R10). */
  warnings?: string[];
}

/** The server spreads the item's own fields at the top level (so the audit middleware records the
 * item's id, not the plan's) plus a `plan` summary — contracts/endpoints.md "Response shapes". */
export interface ItemResult extends PlannedProcedureView {
  plan: { id: string; status: TreatmentPlanStatus } & PlanTotals;
}

export interface LinkablePlan extends PlanSummary {
  open_items: PlannedProcedureView[];
}

export interface ListResult<T> {
  items: T[];
  total: number;
  skip: number;
  take: number;
}

export interface PlanCreateInput {
  patient_id: string;
  title: string;
  description?: string;
  notes?: string;
  encounter_id?: string;
  provider_id?: string;
  total_discount?: number;
}

export type PlanUpdateInput = Partial<Omit<PlanCreateInput, 'patient_id' | 'encounter_id'>> & {
  /** Audit CLN-04: the version of the plan as it was read - a plan changed since answers 409 (reload it). */
  expected_updated_at?: string;
};

export interface AcceptInput {
  acknowledgment_method: AcknowledgmentMethod;
  acknowledgment_note?: string;
  acknowledgment_document_id?: string;
  /** 057 (MVP v1.57 §11): per session (the default) or one fixed price, billed in full or phase by phase. */
  pricing_mode?: PricingMode;
  agreed_total?: string;
  billing_schedule?: BillingSchedule;
  phase_amounts?: { phase_id: string; amount: string }[];
}

export interface PhaseInput {
  name: string;
  description?: string;
  sort_order?: number;
}

export interface ItemInput {
  service_id?: string;
  provider_id?: string | null;
  tooth_number?: number | null;
  tooth_surfaces?: string[];
  dental_kind?: DentalProcedureKind | null;
  name?: string;
  estimated_price?: number;
  discount?: number;
  scheduled_date?: string | null;
  notes?: string;
  sort_order?: number;
  status?: 'cancelled';
}

export interface BulkItemInput {
  service_id: string;
  tooth_numbers: number[];
  discount?: number;
  notes?: string;
  provider_id?: string;
}

export interface ListQuery {
  status?: string;
  patient_id?: string;
  provider_id?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

export const list = async (query: ListQuery = {}): Promise<ListResult<PlanSummary>> => (await api.get<ListResult<PlanSummary>>('/treatment-plans', { params: query })).data;

export const get = async (id: string): Promise<PlanDetail> => (await api.get<PlanDetail>(`/treatment-plans/${id}`)).data;

export const create = async (input: PlanCreateInput): Promise<PlanDetail> => (await api.post<PlanDetail>('/treatment-plans', input)).data;

/** 056: set (1-50) or clear (`null`) the estimate of the plan's sessions; raising it on an open plan needs a reason. */
export const setSessionCount = async (id: string, input: { expected_session_count: number | null; reason?: string }): Promise<PlanDetail> =>
  (await api.put<PlanDetail>(`/treatment-plans/${id}/sessions`, input)).data;

export const update = async (id: string, input: PlanUpdateInput): Promise<PlanDetail> => (await api.put<PlanDetail>(`/treatment-plans/${id}`, input)).data;

export const present = async (id: string): Promise<PlanDetail> => (await api.post<PlanDetail>(`/treatment-plans/${id}/present`)).data;

export const accept = async (id: string, input: AcceptInput): Promise<PlanDetail> => (await api.post<PlanDetail>(`/treatment-plans/${id}/accept`, input)).data;

export const cancel = async (id: string, reason: string): Promise<PlanDetail> => (await api.post<PlanDetail>(`/treatment-plans/${id}/cancel`, { reason })).data;

export const amend = async (id: string): Promise<PlanDetail> => (await api.post<PlanDetail>(`/treatment-plans/${id}/amend`)).data;

export const listForPatient = async (patientId: string, opts: { linkable?: boolean } = {}): Promise<ListResult<PlanSummary | LinkablePlan>> =>
  (await api.get<ListResult<PlanSummary | LinkablePlan>>(`/patients/${patientId}/treatment-plans`, { params: opts })).data;

export const addPhase = async (planId: string, input: PhaseInput): Promise<TreatmentPhase> => (await api.post<TreatmentPhase>(`/treatment-plans/${planId}/phases`, input)).data;

export const updatePhase = async (phaseId: string, input: Partial<PhaseInput>): Promise<TreatmentPhase> => (await api.put<TreatmentPhase>(`/treatment-phases/${phaseId}`, input)).data;

export const removePhase = async (phaseId: string): Promise<{ id: string }> => (await api.delete<{ id: string }>(`/treatment-phases/${phaseId}`)).data;

export const addItem = async (phaseId: string, input: ItemInput): Promise<ItemResult> => (await api.post<ItemResult>(`/treatment-phases/${phaseId}/procedures`, input)).data;

export const addItemsForTeeth = async (phaseId: string, input: BulkItemInput): Promise<PlanDetail> =>
  (await api.post<PlanDetail>(`/treatment-phases/${phaseId}/procedures/bulk`, input)).data;

export const updateItem = async (itemId: string, input: Partial<ItemInput>): Promise<ItemResult> => (await api.put<ItemResult>(`/planned-procedures/${itemId}`, input)).data;

export const removeItem = async (itemId: string): Promise<{ id: string }> => (await api.delete<{ id: string }>(`/planned-procedures/${itemId}`)).data;

export const completeItem = async (itemId: string, input: { completed_date?: string; procedure_id?: string } = {}): Promise<ItemResult> =>
  (await api.post<ItemResult>(`/planned-procedures/${itemId}/complete`, input)).data;
