import api from './client';
import type { InvoiceStatus, NoChargeReason } from './invoices';

export type CreditDisposition =
  | { kind: 'retain' }
  | { kind: 'refund'; allocations: { payment_id: string; amount: string }[] }
  | { kind: 'apply'; invoice_id: string; amount: string };

export type SettlementSource =
  | { kind: 'existing_credit'; reason?: string }
  | ({ kind: 'post_payment_discount'; reason: string } & ({ amount: string } | { percentage: string }));

export const settleInvoice = async (
  invoiceId: string, key: string, source: SettlementSource, disposition: CreditDisposition,
): Promise<{ id: string; discount_request?: { id: string; status: string }; care_financial_request?: { id: string; status: string; target_authorization_required: boolean } }> =>
  (await api.post<{ id: string; discount_request?: { id: string; status: string }; care_financial_request?: { id: string; status: string; target_authorization_required: boolean } }>(
    `/invoices/${invoiceId}/settlements`, { source, disposition }, { headers: { 'Idempotency-Key': key } },
  )).data;

export interface InvoiceDiscountRequest {
  id: string;
  invoice_id: string;
  invoice_number?: string | null;
  requested_by: string;
  patient_amount: string;
  reason: string;
  discount_type: 'fixed' | 'percentage';
  discount_value: string;
  disposition: CreditDisposition | null;
  status: 'requested' | 'approved' | 'declined' | 'withdrawn' | 'expired' | 'invalidated';
  expires_at: string;
}

export const invoiceDiscountRequests = async (mine: boolean, skip: number, take: number) =>
  (await api.get<{ items: InvoiceDiscountRequest[]; total: number }>(
    mine ? '/invoice-discount-requests/mine' : '/invoice-discount-requests', { params: { skip, take } },
  )).data;

export const decideInvoiceDiscount = async (id: string, action: 'approve' | 'decline' | 'withdraw', reason?: string) =>
  (await api.post(`/invoice-discount-requests/${id}/${action}`, { reason })).data;

/** 022 US9-US10 (contracts/endpoints.md *Billing*): the daily cash summary and a provider's income. Money as 2-decimal strings. */
export interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface CashRow {
  id: string;
  payment_number: string;
  kind: 'payment' | 'refund';
  amount: string;
  payment_method: string;
  reference_number: string | null;
  refund_reason: string | null;
  invoice: { id: string; invoice_number: string | null };
  patient: PersonRef & { patient_number: string };
  receiver: PersonRef;
}

export interface CashFigures {
  received: string;
  refunded: string;
  net: string;
}

export interface CashSummary {
  date: string;
  branch_id: string;
  currency: string;
  by_method: (CashFigures & { method: string })[];
  by_receiver: (CashFigures & { receiver: PersonRef })[];
  payments: CashRow[];
  refunds: CashRow[];
  total_received: string;
  total_refunded: string;
  net: string;
}

export interface ProviderIncome {
  /** Null when a reader of anyone's income has not chosen a provider yet (and is not one). */
  provider: PersonRef | null;
  /** Who can be chosen; empty for a doctor, who reads only their own. */
  providers: PersonRef[];
  from: string;
  to: string;
  currency: string | null;
  billed: string;
  credit_notes?: string;
  net_billed?: string;
  collected: string;
  by_day: { date: string; billed: string; collected: string }[];
  /** `visit_category` is set on the consultation rows (no service): the row is named in the interface language from it. */
  by_service: { description: string; quantity: number; amount: string; visit_category?: 'new_consultation' | 'follow_up' | null }[];
}

/** MVP v1.17 §12 rule 27 (revised 2026-10-08): the three lists of *Visits to invoice*. */
export type VisitListState = 'not_invoiced' | 'no_charge' | 'stale_draft' | 'no_visit';

/** One completed visit of *Visits to invoice*. */
export interface VisitToInvoice {
  encounter_id: string;
  encounter_number: string;
  encounter_date: string;
  completed_at: string | null;
  visit_category: 'new_consultation' | 'follow_up';
  patient: PersonRef & { patient_number: string; status: string };
  provider: PersonRef;
  state: VisitListState;
  reason: NoChargeReason | null;
  note: string | null;
  no_charge_by: PersonRef | null;
  no_charge_at: string | null;
  invoice: { id: string; invoice_number: string | null; status: InvoiceStatus; created_at: string; total: string } | null;
}

/** Audit CLN-13 (D9): an appointment an Owner or Admin closed with no visit - nothing to invoice; listed with the reason so none is lost. */
export interface NoVisitRow {
  state: 'no_visit';
  encounter_id: null;
  appointment_id: string;
  appointment_number: string;
  appointment_date: string;
  completed_at: string | null;
  patient: PersonRef & { patient_number: string; status: string };
  provider: PersonRef;
  reason: string | null;
  completed_by: PersonRef | null;
}

export interface VisitsToInvoiceQuery {
  state?: VisitListState;
  reason?: NoChargeReason;
  provider_id?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

export interface VisitsToInvoicePage {
  state: VisitListState;
  /** `NoVisitRow[]` when `state` is `no_visit`. */
  items: (VisitToInvoice | NoVisitRow)[];
  total: number;
  skip: number;
  take: number;
}

/** Invoices Read (rule 27): completed visits not invoiced, with no charge, or whose draft was left unissued (a doctor: their own). */
export const visitsToInvoice = async (query: VisitsToInvoiceQuery = {}): Promise<VisitsToInvoicePage> =>
  (await api.get<VisitsToInvoicePage>('/billing/visits-to-invoice', { params: Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '')) })).data;

/** Payments Read: the day's payments by method and receiver, refunds apart (050: a Payments Read (a) reader gets her own rows only). */
export const cashSummary = async (params: { date?: string; branch_id?: string } = {}): Promise<CashSummary> =>
  (await api.get<CashSummary>('/billing/cash-summary', { params })).data;

/** 050 (MVP v1.48 §12 rule 37): one payment or refund row of a person's collections. */
export interface CollectionRow {
  id: string;
  payment_number: string;
  kind: 'payment' | 'refund';
  amount: string;
  payment_method: string;
  reference_number: string | null;
  refund_reason: string | null;
  /** The instant it was recorded (ISO) and its `HH:mm` in the clinic's time zone. */
  recorded_at: string;
  recorded_time: string;
  /** v1.53: the clinic's local day it was recorded — the day it counts on. */
  recorded_date: string;
  payment_date: string;
  /** The payment date differs from the day it was recorded — it still counts on the recorded day. */
  back_dated: boolean;
  invoice: { id: string; invoice_number: string | null };
  patient: PersonRef & { patient_number: string };
  refund_of: { id: string; payment_number: string } | null;
}

/** 050 (MVP v1.48 §12 rule 37): what one person recorded on one local day of the clinic, in one branch. */
export interface Collections {
  /** The first day (the day itself without a period). */
  date: string;
  /** v1.53 (clinic feedback 2026-10-30): the period, both ends included (`from` = `to` for one day). */
  from: string;
  to: string;
  /** v1.53: the days with a row, in order — each day's figures and the cash of that day. */
  by_day: (CashFigures & { date: string; cash_to_hand_over: string; count: number })[];
  branch: { id: string; name: string | null; name_ar: string | null };
  cashier: PersonRef & { employee_number: string | null };
  currency: string;
  by_method: (CashFigures & { method: string; count: number })[];
  /** Cash received less cash refunded. */
  cash_to_hand_over: string;
  total_received: string;
  total_refunded: string;
  net: string;
  payment_count: number;
  refund_count: number;
  invoice_count: number;
  payments: CollectionRow[];
  refunds: CollectionRow[];
  generated_at: string;
}

export interface CollectionsQuery {
  date?: string;
  /** v1.53: a period instead of `date` — at most 31 days (the server refuses more, an end before the start, or both forms). */
  from?: string;
  to?: string;
  branch_id?: string;
  received_by?: string;
}

/**
 * 050 Payments Read: a person's collections of a day (v1.53: or a period) by the recorded instant — one's own under (a) (naming anyone else is 403);
 * a full grant names any member (`received_by`). No `branch_id` = the active branch.
 */
export const collections = async (query: CollectionsQuery = {}): Promise<Collections> =>
  (await api.get<Collections>('/billing/collections', { params: Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '')) })).data;

/** 050: Income Read (was Invoices Read) — billed by issue date, collected by payment date. A doctor always reads their own. */
export const providerIncome = async (params: { provider_id?: string; from?: string; to?: string } = {}): Promise<ProviderIncome> =>
  (await api.get<ProviderIncome>('/billing/provider-income', { params })).data;

/** 060 (MVP v1.60 §12 rule 40): one bill the desk should collect - an issued invoice owing, or a draft the doctor sent from a visit. */
export interface ToCollectRow {
  id: string;
  invoice_number: string | null;
  status: InvoiceStatus;
  source: 'visit' | 'check_in' | 'plan' | 'other';
  draft_sent: boolean;
  created_at: string;
  sent_at: string;
  patient: PersonRef & { patient_number: string };
  doctor: PersonRef | null;
  patient_balance: string;
}

export interface ToCollectPage {
  items: ToCollectRow[];
  count: number;
  skip: number;
  take: number;
  currency: string;
  latest: { id: string; at: string } | null;
}

/** 060: Invoices Read + Payments Create - the active branch's bills to collect, any day, newest first. */
export const toCollect = async (query: { skip?: number; take?: number } = {}): Promise<ToCollectPage> =>
  (await api.get<ToCollectPage>('/billing/to-collect', { params: query })).data;
