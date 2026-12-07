import api from './client';

/**
 * 058 (MVP v1.58 §11 rules 23-26, §20): additional costs on an accepted treatment plan - the doctor's request, the patient's consent
 * (recorded by staff, naming the recorder and the consenter apart) and the financial approval. Money as clinic-digit strings.
 */
export type AdditionalCostKind = 'extra_session' | 'extra_procedure' | 'other';
export const ADDITIONAL_COST_KINDS: readonly AdditionalCostKind[] = ['extra_session', 'extra_procedure', 'other'];

export type AdditionalCostStatus = 'pending_patient_consent' | 'pending_financial_approval' | 'approved' | 'rejected' | 'withdrawn' | 'expired' | 'invalidated';

export type ConsentOutcome = 'agreed' | 'declined';
export type ConsentGivenBy = 'patient' | 'guardian';
export type ConsentMethod = 'in_person' | 'phone' | 'signed_document';
export const CONSENT_METHODS: readonly ConsentMethod[] = ['in_person', 'phone', 'signed_document'];
export type FinancialDecision = 'approved' | 'rejected';

interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface AdditionalCost {
  id: string;
  treatment_plan_id: string;
  encounter_id: string | null;
  kind: AdditionalCostKind;
  service: { id: string; name: string } | null;
  tooth_number: number | null;
  description: string | null;
  clinical_reason: string;
  proposed_amount: string;
  currency: string;
  status: AdditionalCostStatus;
  requested_by: PersonRef | null;
  requested_at: string;
  /** Set once the patient agreed: the 30 days finance has to decide. */
  expires_at: string | null;
  /** Who consented (the patient or a named guardian) and, apart, who recorded it. */
  consent: {
    outcome: ConsentOutcome;
    given_by: ConsentGivenBy;
    giver_name: string | null;
    method: ConsentMethod;
    document: { id: string; file_name: string } | null;
    recorded_by: PersonRef | null;
    recorded_at: string;
  } | null;
  financial: { decision: FinancialDecision; note: string | null; decided_by: PersonRef | null; decided_at: string } | null;
  withdrawn: { by: PersonRef | null; at: string } | null;
  planned_procedure_id: string | null;
  plan_agreement_id: string | null;
  plan: { id: string; plan_number: string; title: string; status: string; patient: { id: string; name: string; name_ar: string | null; patient_number: string } };
}

export interface AdditionalCostPage {
  items: AdditionalCost[];
  total: number;
  skip: number;
  take: number;
}

export interface RequestInput {
  kind: AdditionalCostKind;
  service_id?: string | null;
  tooth_number?: number | null;
  description?: string | null;
  clinical_reason: string;
  proposed_amount: string;
}

export interface ConsentInput {
  outcome: ConsentOutcome;
  given_by: ConsentGivenBy;
  giver_name?: string | null;
  method: ConsentMethod;
  document_id?: string | null;
}

/** A request still waits for someone. */
export const isPending = (status: AdditionalCostStatus) => status === 'pending_patient_consent' || status === 'pending_financial_approval';

export const forPlan = async (planId: string): Promise<AdditionalCost[]> => (await api.get<AdditionalCost[]>(`/treatment-plans/${planId}/additional-costs`)).data;

/** Additional Costs Request: the doctor asks (accepted or in-progress plan only). */
export const request = async (planId: string, input: RequestInput): Promise<AdditionalCost> =>
  (await api.post<AdditionalCost>(`/treatment-plans/${planId}/additional-costs`, input)).data;

/** The queue: what waits for the caller (the desk's consents, finance's approvals), oldest first; `patient_id` narrows it to one patient. */
export const queue = async (params: { status?: AdditionalCostStatus; patient_id?: string; skip?: number; take?: number } = {}): Promise<AdditionalCostPage> =>
  (await api.get<AdditionalCostPage>('/additional-costs', { params })).data;

export const recordConsent = async (id: string, input: ConsentInput): Promise<AdditionalCost> => (await api.post<AdditionalCost>(`/additional-costs/${id}/consent`, input)).data;

export const decide = async (id: string, input: { decision: FinancialDecision; note?: string | null }): Promise<AdditionalCost> =>
  (await api.post<AdditionalCost>(`/additional-costs/${id}/decision`, input)).data;

export const withdraw = async (id: string): Promise<AdditionalCost> => (await api.post<AdditionalCost>(`/additional-costs/${id}/withdraw`)).data;
