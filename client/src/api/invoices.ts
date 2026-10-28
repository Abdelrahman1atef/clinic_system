import api from './client';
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
  total: string;
  patient_total: string;
  insurer_total: string;
  patient_balance: string;
  insurer_balance: string;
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
  status: string;
  /** What was refunded of this payment so far (0.00 on a refund row) — the refundable amount is `amount − refunded`. */
  refunded: string;
}

export interface InvoiceCreditNote {
  id: string;
  credit_number: string;
  reason: string;
  procedure_id: string | null;
  patient_amount: string;
  insurer_amount: string;
  patient_tax: string;
  insurer_tax: string;
}

export interface Invoice extends InvoiceSummary {
  currency: string;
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
  visit_category: 'new_consultation' | 'follow_up';
  /** 049: `null` = not set. */
  fee: string | null;
  amount: string;
  state: ConsultationState;
  /** A draft has no number yet. */
  invoice: { id: string; invoice_number: string | null; status: InvoiceStatus } | null;
  no_charge_reason: NoChargeReason | null;
}

export const visitConsultation = async (encounterId: string): Promise<VisitConsultation> =>
  (await api.get<VisitConsultation>(`/encounters/${encounterId}/consultation`)).data;

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08): why a completed visit has no invoice — `free_follow_up` and `covered_by_plan` are the
 * system's, `waived` a person's (with a note).
 */
export type NoChargeReason = 'free_follow_up' | 'covered_by_plan' | 'waived';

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

/** Invoices Update (rule 27): *Mark no charge* — a completed visit without a live invoice, waived with a note (3-500 characters). */
export const markNoCharge = async (encounterId: string, note: string): Promise<NoChargeResult> =>
  (await api.post<NoChargeResult>(`/encounters/${encounterId}/no-charge`, { note })).data;

export const update = async (id: string, input: InvoiceHeaderInput): Promise<Invoice> => (await api.put<Invoice>(`/invoices/${id}`, input)).data;

export const addItem = async (id: string, input: ItemInput): Promise<InvoiceItem> => (await api.post<InvoiceItem>(`/invoices/${id}/items`, input)).data;

export const updateItem = async (itemId: string, input: ItemInput): Promise<InvoiceItem> => (await api.put<InvoiceItem>(`/invoice-items/${itemId}`, input)).data;

export const deleteItem = async (itemId: string): Promise<{ id: string }> => (await api.delete<{ id: string }>(`/invoice-items/${itemId}`)).data;

export const refresh = async (id: string): Promise<Invoice> => (await api.post<Invoice>(`/invoices/${id}/refresh`, {})).data;

export const issue = async (id: string): Promise<Invoice> => (await api.post<Invoice>(`/invoices/${id}/issue`, {})).data;

export const cancel = async (id: string, reason: string): Promise<Invoice> => (await api.post<Invoice>(`/invoices/${id}/cancel`, { reason })).data;

/** 022 US5: the invoices that still owe money for a patient (a doctor sees their own visits' invoices). */
export const outstandingFor = async (patientId: string): Promise<{ items: InvoiceSummary[]; total: number }> =>
  (await api.get<{ items: InvoiceSummary[]; total: number }>(`/patients/${patientId}/outstanding`)).data;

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

/** Invoices Update (022 US7): a credit note for one billed procedure or explicit amounts per share. */
export const createCreditNote = async (invoiceId: string, input: CreditNoteInput): Promise<RecordedCreditNote> =>
  (await api.post<RecordedCreditNote>(`/invoices/${invoiceId}/credit-notes`, input)).data;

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

export interface PlanInvoices {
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

/** One credit note of a patient, with the invoice it lowers (the hub's *Billing* tab). */
export interface PatientCreditNote extends InvoiceCreditNote {
  invoice_id: string;
  invoice_number: string | null;
  created_at: string;
}

/** Invoices Read (full scope — a doctor's summary gets none): every credit note of a patient, newest first. */
export const creditNotesFor = async (patientId: string): Promise<{ items: PatientCreditNote[]; total: number }> =>
  (await api.get<{ items: PatientCreditNote[]; total: number }>(`/patients/${patientId}/credit-notes`)).data;
