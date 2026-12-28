import api from './client';
import type { ReturnRequest } from './returns';
import type { InvoiceEInvoice } from './einvoicing';
import type { FileTypeValue, InvoiceStatusValue, LineKindValue } from '../components/billing/math';

/**
 * 022 (MVP v1.17 §12, contracts/endpoints.md *Invoices*): money arrives as 2-decimal strings, dates as `YYYY-MM-DD`.
 * A doctor (Invoices Read `summary`) gets payments and credit notes as empty lists.
 */

export type InvoiceStatus = InvoiceStatusValue;
export type LineKind = LineKindValue;
export type DiscountType = 'fixed' | 'percentage';

export interface InvoicePerson {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface InvoicePatient extends InvoicePerson {
  patient_number: string;
}

export interface InvoiceCompany {
  id: string;
  name: string;
  name_ar: string | null;
}

/** One row of the list. */
export interface InvoiceSummary {
  id: string;
  invoice_number: string | null;
  invoice_date: string;
  visit_date?: string | null;
  issued_at?: string | null;
  timezone?: string;
  latest_collection?: { id: string; number: string; recorded_at: string; collector: InvoicePerson } | null;
  due_date: string | null;
  status: InvoiceStatus;
  patient: InvoicePatient;
  encounter_id: string | null;
  treatment_plan_id: string | null;
  /** 037 (MVP v1.33 §12 rule 28): set on a check-in invoice — the appointment it was paid for at reception. */
  appointment_id?: string | null;
  appointment?: { id: string; start_time: string } | null;
  provider: InvoicePerson | null;
  insurance_company: InvoiceCompany | null;
  file_type: FileTypeValue;
  paid_amount?: string;
  total: string;
  patient_total: string;
  insurer_total: string;
  patient_balance: string;
  insurer_balance: string;
  /** 063: the worst state of the invoice's e-invoice documents; `none` without any. */
  einvoice_status?: 'none' | 'pending' | 'reported' | 'cleared' | 'rejected';
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  service_id: string | null;
  procedure_id: string | null;
  planned_procedure_id: string | null;
  line_kind: LineKind;
  description: string;
  quantity: number;
  unit_price: string;
  discount: string;
  total: string;
  tooth_number: number | null;
  vat_exempt: boolean;
  patient_share: string;
  insurer_share: string;
  patient_tax: string;
  insurer_tax: string;
}

export interface InvoicePayment {
  id: string;
  payment_number: string;
  kind: 'payment' | 'refund';
  refund_of_payment_id: string | null;
  amount: string;
  payment_method: string;
  payment_date: string;
  reference_number: string | null;
  notes: string | null;
  refund_reason: string | null;
  refund_kind?: import('./payments').RefundKind | null;
  status: string;
  /** What was refunded of this payment so far (0.00 on a refund row) — the refundable amount is `amount − refunded`. */
  refunded: string;
  /** 062 FR-011: what the patient owed right after THIS payment - the ticket's own figure, so a receipt reprint matches the ticket and never moves. */
  balance_after: string;
  /** 052 (MVP v1.50 §12 rule 35): *Received by* — who recorded it (absent on answers from before v1.50). */
  received_by_user?: InvoicePerson & { employee_number: string | null };
}

/** 052 (MVP v1.50 §12 rule 16): the route an invoice is billed by — the patient's coverage, or cash whatever is on file. */
export type BillAs = 'coverage' | 'cash';

export interface InvoiceCreditNote {
  id: string;
  credit_number: string;
  reason: string;
  procedure_id: string | null;
  invoice_item_id?: string | null;
  patient_amount: string;
  insurer_amount: string;
  patient_tax: string;
  insurer_tax: string;
  created_at?: string;
  /** 063: a Phase 1 credit note carries its own seller and basic QR, fixed at issue. */
  einvoice_phase1?: import('./einvoicing').EInvoicePhase1 | null;
}

export interface Invoice extends InvoiceSummary {
  currency: string;
  /** 079: the version the client read. A save that names none is refused (428); one that names a version someone else has replaced is refused (409 stale_write). */
  updated_at: string;
  /** 063: the e-invoice mode and documents (no content) - `null` for a doctor's summary view. */
  einvoice?: InvoiceEInvoice | null;
  /** 052 (v1.50): absent on answers from before v1.50 (read as `coverage`). */
  bill_as?: BillAs;
  /** `visit_category` names the consultation line in the interface language (its stored description is English). */
  encounter: { id: string; encounter_number: string; encounter_date: string; visit_category?: 'new_consultation' | 'follow_up'; status?: string } | null;
  discount_pct: number | null;
  copay_pct: number | null;
  medication_copay_pct: number | null;
  coverage_expired: boolean;
  vat_rate: string;
  vat_exempt_reason: 'none' | 'citizen';
  discount_amount: string;
  discount_type: DiscountType | null;
  subtotal: string;
  tax_amount: string;
  patient_paid: string;
  insurer_paid: string;
  credit_patient: string;
  credit_insurer: string;
  issued_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  notes: string | null;
  items: InvoiceItem[];
  /** Translation keys (`billing.card_expired`, `billing.no_nationality`). */
  warnings: string[];
  payments: InvoicePayment[];
  credit_notes: InvoiceCreditNote[];
  credit_applications?: CreditApplication[];
  consultation_invoice?: {
    id: string; invoice_number: string | null; status: InvoiceStatus;
    total: string; patient_balance: string; patient_paid: string | null;
  } | null;
}

export interface CreditApplication {
  id: string;
  amount: string;
  date: string;
  source: { id: string; invoice_number: string | null };
  target: { id: string; invoice_number: string | null };
}

export interface InvoiceQuery {
  status?: InvoiceStatus;
  from?: string;
  to?: string;
  patient_id?: string;
  provider_id?: string;
  insurance_company_id?: string;
  encounter_id?: string;
  overdue?: boolean;
  /** 063: `none | pending | reported | cleared | rejected`. */
  einvoice_status?: 'none' | 'pending' | 'reported' | 'cleared' | 'rejected';
  skip?: number;
  take?: number;
}

export interface InvoicePage {
  items: InvoiceSummary[];
  total: number;
  skip: number;
  take: number;
}

export interface ItemInput {
  description?: string;
  quantity?: number;
  unit_price?: number | string;
  discount?: number | string;
  line_kind?: LineKind;
  service_id?: string | null;
  tooth_number?: number | null;
  vat_exempt?: boolean;
}

export interface InvoiceHeaderInput {
  due_date?: string | null;
  notes?: string | null;
  discount_type?: DiscountType | null;
  discount_amount?: number | string | null;
  /** 052 (MVP v1.50 §12 rule 16): the desk switches a draft cash ↔ coverage (re-snapshotted on the server). */
  bill_as?: BillAs;
}

const clean = (q: InvoiceQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null && v !== false));

export const list = async (query: InvoiceQuery = {}): Promise<InvoicePage> => (await api.get<InvoicePage>('/invoices', { params: clean(query) })).data;

export const get = async (id: string): Promise<Invoice> => (await api.get<Invoice>(`/invoices/${id}`)).data;

/** A manual draft for a patient (Invoices Create). */
export const create = async (input: { patient_id: string; items?: ItemInput[]; notes?: string | null }): Promise<Invoice> => (await api.post<Invoice>('/invoices', input)).data;

/** The visit's live invoice — created when it has none. Idempotent. */
export const forEncounter = async (encounterId: string): Promise<Invoice> => (await api.post<Invoice>(`/encounters/${encounterId}/invoice`, {})).data;

/**
 * Owner 2026-10-24 (MVP v1.38 §12 rule 35): where a visit's consultation stands — on the appointment's check-in invoice, on the visit's
 * own invoice, on neither although one exists (its line was removed), not charged (rule 27), no fee for its category, or to bill when
 * the visit is completed. 049 (MVP v1.47 §12 rule 35): `fee_not_set` — the category's fee was never chosen (the consultation is
 * undecided; the visit's invoice is not issued until it is).
 */
export type ConsultationState = 'check_in_invoice' | 'visit_invoice' | 'not_on_invoice' | 'no_charge' | 'no_fee' | 'fee_not_set' | 'pending';

/** The consultation as one of the visit's services: its rule-14 fee, the amount it is (or will be) billed at and the invoice that bills it. */
export interface VisitConsultation {
  visit_category: 'new_consultation' | 'follow_up' | 'treatment_session' | 'pending_classification';
  /** 049: `null` = not set. */
  fee: string | null;
  amount: string;
  state: ConsultationState;
  /** A draft has no number yet. */
  invoice: { id: string; invoice_number: string | null; status: InvoiceStatus } | null;
  no_charge_reason: NoChargeReason | null;
  /** Owner review 2026-10-31: a treatment session reads with its plan and session number (`of` null = the plan was never estimated). */
  session?: { plan_id: string; plan_number: string; number: number | null; of: number | null } | null;
}

export const visitConsultation = async (encounterId: string): Promise<VisitConsultation> =>
  (await api.get<VisitConsultation>(`/encounters/${encounterId}/consultation`)).data;

/** 052 (MVP v1.50 §12 rule 38): what *Send bill* did — the invoice in the reader's scope, with how it came to be. */
export interface SentBill {
  invoice: Invoice;
  /** A new draft: the visit's first invoice, or a supplementary one (rule 39). */
  created: boolean;
  supplementary: boolean;
  /** Only issued invoices and nothing new to bill: the newest, as it is. */
  unchanged: boolean;
  /** The sent draft no longer billed anything: it was withdrawn. */
  cancelled: boolean;
  /** `billing.route_frozen` when an issued invoice keeps its route. */
  warnings: string[];
}

/**
 * Invoices Send (052, MVP v1.50 §12 rule 38): *Send insurance bill* (`coverage`) / *Send cash bill* (`cash`) — the open visit's draft
 * prepared for the desk; the visit stays open. 409 `invoice.nothing_to_bill_reason.*` (`error.reason`) when nothing is billable.
 */
export const sendBill = async (encounterId: string, billAs: BillAs): Promise<SentBill> =>
  (await api.post<SentBill>(`/encounters/${encounterId}/bill`, { bill_as: billAs })).data;

/** 052 (rule 35, *Collected by*): who recorded an invoice's patient payments — one entry per person, net of refunds. */
export interface CollectorIdentity {
  id: string;
  name: string;
  name_ar: string | null;
  employee_number: string | null;
}

export interface Collector extends CollectorIdentity {
  amount: string;
  method: string;
  last_paid_at: string;
  count: number;
}

/** 052: an invoice that bills some of a visit's services. */
export interface VisitBillingInvoice {
  id: string;
  invoice_number: string | null;
  status: InvoiceStatus;
  bill_as: BillAs;
  source: 'visit' | 'check_in' | 'plan' | 'other';
  /** A visit invoice after its first one (rule 39). */
  supplementary: boolean;
  patient_balance: string;
  insurer_balance: string;
  /** `null` without Payments Read (a doctor sees the state only). */
  collected_by: (CollectorIdentity | Collector)[] | null;
}

/** 052 (MVP v1.50 §12 rules 35, 38): a visit's services and the invoices that bill them. */
export interface VisitBilling {
  encounter_status: 'in_progress' | 'completed' | 'cancelled';
  /** *Send insurance bill* applies: an insurance coverage in force on the visit day. */
  can_bill_insurance: boolean;
  /** Completed services with a price on no invoice. */
  unbilled_count: number;
  /** The visit is open, its bill was sent and services were added since (*Send again*). */
  bill_out_of_date: boolean;
  invoices: VisitBillingInvoice[];
  consultation: VisitConsultation;
  /** Each completed service → the invoice that bills it (`null` = not billed yet). */
  rows: Record<string, VisitBillingRow>;
}

/** One completed service of the visit and where it is billed. */
export interface VisitBillingRow {
  invoice_id: string | null;
  via_plan: boolean;
  /** Planned work of a fixed-price plan: covered by its agreement, not on the visit's bill. */
  covered_by_agreement?: boolean;
  /** v1.63.8 (§12 rule 44): the service is on a line of an issued invoice - billed and locked (answers 409 `procedure.billed_locked` to a change). */
  locked?: boolean;
  locked_invoice?: { id: string; invoice_number: string | null } | null;
  /** The open return request on this service. */
  return_request?: ReturnRequest | null;
}

/** Invoices Read (a doctor's own visits): the visit's services and their collection. */
export const visitBilling = async (encounterId: string): Promise<VisitBilling> => (await api.get<VisitBilling>(`/encounters/${encounterId}/billing`)).data;

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08): why a completed visit has no invoice — `free_follow_up` and `covered_by_plan` are the
 * system's, `waived` a person's (with a note).
 */
export type NoChargeReason = 'free_follow_up' | 'covered_by_plan' | 'waived' | 'treatment_session';

/** Rule 27: a completed visit's billing state — its live invoice, else its stored reason, else *Not invoiced*. */
export interface VisitBillingState {
  state: 'invoiced' | 'no_charge' | 'not_invoiced';
  /** Set for `no_charge` only. */
  reason: NoChargeReason | null;
  invoice_id?: string;
  invoice_status?: InvoiceStatus;
  /** `covered_by_plan`: the live invoice that already bills the visit's work, when known. */
  plan_invoice_id?: string;
}

export interface NoChargeResult {
  id: string;
  encounter_number: string;
  no_charge_reason: NoChargeReason | null;
  no_charge_note: string | null;
  no_charge_by: string | null;
  no_charge_at: string | null;
  billing_state: VisitBillingState;
}

export interface VisitWaiverRequestResult {
  id: string;
  episode_id: string;
  encounter_id: string;
  request_type: 'waiver';
  status: 'pending' | 'executed' | 'rejected' | 'withdrawn' | 'expired' | 'invalidated';
  reason: string;
  requester_id: string;
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
  expires_at: string;
}

export const visitWaiverRequests = async (mine: boolean) =>
  (await api.get<VisitWaiverRequestResult[]>(`/invoice-waiver-requests${mine ? '/mine' : ''}`, { params: { status: 'pending' } })).data;

export const decideVisitWaiverRequest = async (id: string, action: 'approve' | 'decline' | 'withdraw', reason?: string) =>
  (await api.post<VisitWaiverRequestResult>(`/invoice-waiver-requests/${id}/${action}`, { reason })).data;

/** Invoices Update (rule 27): *Mark no charge* — a completed visit without a live invoice, waived with a note (3-500 characters). */
export const markNoCharge = async (encounterId: string, note: string): Promise<NoChargeResult | VisitWaiverRequestResult> =>
  (await api.post<NoChargeResult | VisitWaiverRequestResult>(`/encounters/${encounterId}/no-charge`, { note })).data;

/** 079: a save names the version it was read at (`expected_updated_at`), so it cannot silently overwrite a bill someone else changed. Required in
 * the input type, so a call site cannot forget it. */
export const update = async (id: string, input: InvoiceHeaderInput & { expected_updated_at: string }): Promise<Invoice> =>
  (await api.put<Invoice>(`/invoices/${id}`, input)).data;

export const addItem = async (id: string, input: ItemInput): Promise<InvoiceItem> => (await api.post<InvoiceItem>(`/invoices/${id}/items`, input)).data;

export const updateItem = async (itemId: string, input: ItemInput): Promise<InvoiceItem> => (await api.put<InvoiceItem>(`/invoice-items/${itemId}`, input)).data;

export const deleteItem = async (itemId: string): Promise<{ id: string }> => (await api.delete<{ id: string }>(`/invoice-items/${itemId}`)).data;

export const refresh = async (id: string): Promise<Invoice> => (await api.post<Invoice>(`/invoices/${id}/refresh`, {})).data;

/** #129: what issuing an invoice did to the accounts, carried back so the desk is not told a half-truth. */
export type LedgerOutcome = { posted: true } | { posted: false; reason: 'no_active_book' | 'before_cutover' };

export const issue = async (id: string): Promise<Invoice & { ledger?: LedgerOutcome }> =>
  (await api.post<Invoice & { ledger?: LedgerOutcome }>(`/invoices/${id}/issue`, {})).data;

export const cancel = async (id: string, reason: string): Promise<Invoice> => (await api.post<Invoice>(`/invoices/${id}/cancel`, { reason })).data;

/** 022 US5: the invoices that still owe money for a patient (a doctor sees their own visits' invoices). */
export const outstandingFor = async (patientId: string, settlementTarget = false): Promise<{ items: InvoiceSummary[]; total: number }> =>
  (await api.get<{ items: InvoiceSummary[]; total: number }>(`/patients/${patientId}/outstanding`,
    settlementTarget ? { params: { settlement_target: true } } : undefined)).data;

export interface CreditNoteInput {
  reason: string;
  procedure_id?: string | null;
  patient_amount?: number | string | null;
  insurer_amount?: number | string | null;
}

/** What `POST /invoices/:id/credit-notes` answers: the note and where the invoice stands after it. */
export interface RecordedCreditNote extends InvoiceCreditNote {
  invoice: { id: string; status: InvoiceStatus; patient_balance: string; insurer_balance: string };
}

export interface ManualCreditRequest {
  id: string;
  invoice_id: string;
  episode_id: string;
  request_type: 'manual_credit';
  status: 'pending' | 'approved_pending_execution' | 'executed' | 'rejected' | 'withdrawn' | 'invalidated' | 'expired';
  payload: CreditNoteInput;
  reason: string;
  requester_id: string;
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
  invoice_number?: string | null;
  expires_at: string;
  execution_reference: string | null;
}

export const manualCreditApprovalRequests = async (mine = false): Promise<ManualCreditRequest[]> =>
  (await api.get<{ items: ManualCreditRequest[]; total: number }>(`/invoice-credit-requests${mine ? '/mine' : ''}`)).data.items;

export type ManualCreditDecision = 'approve' | 'decline' | 'withdraw';
export const decideManualCreditRequest = async (id: string, decision: ManualCreditDecision, reason?: string) =>
  (await api.post(`/invoice-credit-requests/${id}/${decision}`, reason ? { reason } : {})).data;

export interface PatientCreditApplicationRequest {
  id: string;
  request_type: 'patient_credit_application';
  status: 'pending' | 'approved_pending_execution' | 'executed' | 'rejected' | 'withdrawn' | 'invalidated' | 'expired';
  source_episode_id: string;
  target_episode_id: string;
  expected_episode_revision: number;
  target_episode_revision: number;
  target_authorized_by_id: string | null;
  target_authorized_at: string | null;
  source_invoice_id: string;
  source_invoice_number: string | null;
  target_invoice_id: string;
  amount: string;
  reason: string;
  requester_id: string;
  requester?: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null;
  target_visit_number: string | null;
  expires_at: string;
  created_at: string;
  decided_by_id: string | null;
  decision_reason: string | null;
  executed_at: string | null;
  execution_reference: string | null;
}

export type PatientCreditApplicationQueue = 'mine' | 'target' | 'finance';
export const patientCreditApplicationRequests = async (queue: PatientCreditApplicationQueue): Promise<PatientCreditApplicationRequest[]> => {
  const path = queue === 'mine' ? '/my-applications' : queue === 'target' ? '/target-applications' : '/applications';
  return (await api.get<{ items: PatientCreditApplicationRequest[]; total: number }>(`/invoice-credit-requests${path}`)).data.items;
};

export type PatientCreditApplicationDecision = 'authorize-target' | 'decline-target' | 'approve-application' | 'reject-application' | 'withdraw-application';
export const decidePatientCreditApplication = async (id: string, decision: PatientCreditApplicationDecision, reason?: string) =>
  (await api.post(`/invoice-credit-requests/${id}/${decision}`, reason ? { reason } : {})).data;

/** Invoices Update (022 US7): a credit note for one billed procedure or explicit amounts per share. */
export const createCreditNote = async (invoiceId: string, input: CreditNoteInput, idempotencyKey?: string): Promise<RecordedCreditNote | ManualCreditRequest | ReturnRequest> =>
  (await api.post<RecordedCreditNote | ManualCreditRequest | ReturnRequest>(`/invoices/${invoiceId}/credit-notes`, input,
    idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined)).data;

export interface PlanInvoiceInput {
  scope: 'plan' | 'phase' | 'items';
  phase_id?: string;
  planned_procedure_ids?: string[];
}

export interface PlanInvoiceResult extends Invoice {
  skipped: { planned_procedure_id: string; name: string; reason: 'already_invoiced' | 'cancelled' }[];
}

/** Invoices Create (022 US6): a draft for the chosen part of an accepted plan. */
export const forPlan = async (planId: string, input: PlanInvoiceInput): Promise<PlanInvoiceResult> =>
  (await api.post<PlanInvoiceResult>(`/treatment-plans/${planId}/invoices`, input)).data;

/** 057 (MVP v1.57 §12): what a fixed-price plan agreed, billed (net of VAT) and has left to bill, per phase too. */
export interface PlanAgreementFigures {
  version: number;
  billing_schedule: 'full' | 'by_phase' | null;
  agreed_total: string;
  billed_net: string;
  remaining_to_bill: string;
  /** Owner review 2026-10-31: the VAT really billed so far, the total billed including it, and the VAT of the agreed price for this patient now. */
  vat_billed?: string;
  total_billed?: string;
  vat_now?: { vat_rate: string; exempt: boolean; agreed_vat: string; agreed_total_incl_vat: string };
  phases: { phase_id: string; amount: string; billed: string; remaining: string }[];
}

export interface PlanInvoices {
  /** `null` for a per-session plan. */
  agreement?: PlanAgreementFigures | null;
  invoices: InvoiceSummary[];
  billed: string;
  paid: string;
  remaining: string;
  currency: string;
  /** The plan's items already on a live invoice — the *Invoice plan…* dialog disables them. */
  invoiced_item_ids: string[];
}

/** Invoices Read (022 US6): the plan page's billed / paid / remaining (a doctor gets the figures without the list). */
export const ofPlan = async (planId: string): Promise<PlanInvoices> => (await api.get<PlanInvoices>(`/treatment-plans/${planId}/invoices`)).data;

/**
 * v1.63.11 (MVP §12 rule 45): the account statement by doctor - the patient's issued invoices in numbered tables, one per doctor
 * (`doctor: null` = the last table, *Not linked to a doctor*). A doctor's `summary` scope gets `paid` / `credited` as `null`, no payments,
 * credit notes or return requests, and only their own table(s).
 */
export interface StatementTotals {
  billed: string;
  paid: string | null;
  credited: string | null;
  owing: string;
  credit_due: string;
}

export interface StatementPayment {
  payment_number: string;
  kind: 'payment' | 'refund' | string;
  amount: string;
  payment_method: string;
  date: string;
  time: string;
  received_by: { id?: string; name: string; name_ar: string | null };
  status: string;
}

export interface StatementCreditNote {
  id: string;
  credit_number: string;
  date: string;
  amount: string;
}

export interface StatementRow {
  invoice_id: string;
  invoice_number: string | null;
  status: string;
  date: string;
  time: string;
  visit: { id: string; number: string } | null;
  lines: string[];
  billed: string;
  paid: string | null;
  credited: string | null;
  owing: string;
  credit_due: string;
  insurer: { billed: string; balance: string };
  payments: StatementPayment[];
  credit_notes: StatementCreditNote[];
  credit_applications?: CreditApplication[];
  return_requested: string[];
}

export interface StatementTable {
  number: number;
  doctor: { id: string; name: string; name_ar: string | null } | null;
  rows: StatementRow[];
  totals: StatementTotals;
}

export interface Statement {
  patient: { id: string; name: string; name_ar: string | null; patient_number: string };
  currency: string;
  period: { from: string | null; to: string | null };
  scope: 'all' | 'summary';
  /** More invoices than `limit`: the totals cover only the latest `limit` ones. */
  truncated: boolean;
  limit: number;
  generated_at: string;
  tables: StatementTable[];
  totals: StatementTotals;
}

/** Invoices Read (a doctor's summary scope: their own tables, no payments): the patient's account statement, optionally for a period on the invoice date. */
export const statement = async (patientId: string, params: { from?: string; to?: string } = {}): Promise<Statement> =>
  (await api.get<Statement>(`/patients/${patientId}/statement`, { params: clean(params) })).data;

/** One credit note of a patient, with the invoice it lowers (the hub's *Billing* tab). */
export interface PatientCreditNote extends InvoiceCreditNote {
  invoice_id: string;
  invoice_number: string | null;
  created_at: string;
}

/** Invoices Read (full scope — a doctor's summary gets none): every credit note of a patient, newest first. */
export const creditNotesFor = async (patientId: string): Promise<{ items: PatientCreditNote[]; total: number }> =>
  (await api.get<{ items: PatientCreditNote[]; total: number }>(`/patients/${patientId}/credit-notes`)).data;
