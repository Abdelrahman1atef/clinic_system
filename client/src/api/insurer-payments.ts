import api from './client';

/** 022 US8 (contracts/endpoints.md *Insurer receivables*): what insurance companies owe, and what they paid. Money as 2-decimal strings. */
export type InsurerPaymentMethod = 'bank_transfer' | 'cheque' | 'other';
export const INSURER_PAYMENT_METHODS: readonly InsurerPaymentMethod[] = ['bank_transfer', 'cheque', 'other'];

export interface ReceivableInvoice {
  id: string;
  invoice_number: string | null;
  invoice_date: string;
  due_date: string | null;
  status: string;
  patient: { id: string; name: string; name_ar: string | null; patient_number: string };
  total: string;
  insurer_total: string;
  insurer_paid: string;
  /** Below zero = a credit due to the insurer (MVP §12 rule 20: a credit note on a share it had already paid); takes no allocation. */
  insurer_balance: string;
  age_days: number;
}

export interface Receivables {
  company: { id: string; name: string; name_ar: string | null };
  /** Every issued invoice of the company whose insurer balance is not zero, oldest first — owed and credit rows. */
  invoices: ReceivableInvoice[];
  /** What is owed only (credit rows are left out). */
  ageing: { d0_30: string; d31_60: string; d61_90: string; d90_plus: string };
  /** Total owed: the positive insurer balances. */
  total: string;
  /** Total credit due to the insurer, as a positive amount. */
  credit_due: string;
  /** `total` − `credit_due`; below zero when the clinic owes the insurer more than it is owed. */
  net: string;
  currency: string;
}

/** The rows that can take an allocation: an insurer balance above zero. */
export const owedRows = (invoices: ReceivableInvoice[]): ReceivableInvoice[] => invoices.filter((i) => Number(i.insurer_balance) > 0);

export interface InsurerPayment {
  id: string;
  insurance_company_id: string;
  payment_number: string;
  amount: string;
  payment_date: string;
  method: InsurerPaymentMethod;
  reference_number: string | null;
  notes: string | null;
  allocations: { id: string; invoice_id: string; amount: string }[];
  /** Display capability; server authorization remains authoritative. */
  can_reverse_directly: boolean;
  /** Audit C5-17: set once the payment was reversed (never deleted); its allocations went back to their invoices. */
  reversed_at: string | null;
  reversal_reason: string | null;
}

export interface InsurerPaymentPage {
  items: InsurerPayment[];
  total: number;
  skip: number;
  take: number;
}

export interface InsurerPaymentInput {
  insurance_company_id: string;
  amount: string | number;
  payment_date?: string | null;
  method: InsurerPaymentMethod;
  reference_number?: string | null;
  notes?: string | null;
  allocations: { invoice_id: string; amount: string | number }[];
}

export interface InsurerApprovalRequest {
  id: string;
  episode_id: string;
  invoice_id: string | null;
  request_type: 'insurer_allocation' | 'insurer_reversal' | 'insurer_adjudication';
  status: string;
  payload: {
    insurer_payment_id?: string;
    insurance_company_id?: string;
    allocations?: Array<{ invoice_id: string; amount: string; expected_insurer_balance?: string; allocation_id?: string }>;
    invoice_id?: string;
    adjudication?: { decision: string; amount: string; payer_reason: string; contract_reference: string; invoice_item_id?: string; resolves_adjudication_id?: string };
  };
  reason: string;
  requester_id: string;
  requester: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
  decision_reason: string | null;
  expires_at: string;
  created_at: string;
  decided_at: string | null;
  executed_at: string | null;
}

/** Invoices Read: the company's issued invoices with an insurer balance (owed or credit due), oldest first, with the ageing buckets. */
export const receivables = async (companyId: string): Promise<Receivables> => (await api.get<Receivables>(`/insurance-companies/${companyId}/receivables`)).data;

/** Invoices Update: one payment allocated across invoices (Σ ≤ amount, each ≤ the invoice's insurer balance). */
export const create = async (input: InsurerPaymentInput): Promise<InsurerPayment> => (await api.post<InsurerPayment>('/insurer-payments', input)).data;

/** Income Read: the insurance company's payments, newest first (reversed ones included, marked). */
export const list = async (insuranceCompanyId: string, skip = 0, take = 20): Promise<InsurerPaymentPage> =>
  (await api.get<InsurerPaymentPage>('/insurer-payments', { params: { insurance_company_id: insuranceCompanyId, skip, take } })).data;

/** Invoices Update (audit C5-17, D15): reverse a payment with a reason (3-300 characters) - the allocations go back to their invoices. */
export const reverse = async (id: string, reason: string): Promise<InsurerPayment> => (await api.post<InsurerPayment>(`/insurer-payments/${id}/reverse`, { reason })).data;

export const submitAllocationRequest = async (paymentId: string, input: {
  allocations: { invoice_id: string; amount: string }[]; reason: string; idempotency_key: string;
}) => (await api.post<InsurerApprovalRequest>(`/insurer-payments/${paymentId}/allocation-requests`, input)).data;

export const submitReversalRequest = async (paymentId: string, input: { reason: string; idempotency_key: string }) =>
  (await api.post<InsurerApprovalRequest>(`/insurer-payments/${paymentId}/reversal-requests`, input)).data;

export const submitAdjudicationRequest = async (invoiceId: string, input: {
  decision: string; amount: string; payer_reason: string; contract_reference: string; invoice_item_id?: string;
  resolves_adjudication_id?: string; reason: string; idempotency_key: string;
}) => (await api.post<InsurerApprovalRequest>(`/insurer-payments/${invoiceId}/adjudication-requests`, input,
  { headers: { 'Idempotency-Key': input.idempotency_key } })).data;

export const insurerApprovalRequests = async (kind: 'allocation' | 'reversal' | 'adjudication', mine: boolean) =>
  (await api.get<InsurerApprovalRequest[]>(`/insurer-payments/${kind}-requests${mine ? '/mine' : ''}`)).data;

export const decideInsurerRequest = async (kind: 'allocation' | 'reversal' | 'adjudication', id: string, action: 'approve' | 'reject' | 'withdraw', reason?: string) =>
  (await api.post<InsurerApprovalRequest>(`/insurer-payments/${kind}-requests/${id}/${action}`, { reason })).data;
