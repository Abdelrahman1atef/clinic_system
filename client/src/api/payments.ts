import api from './client';
import { fromMinor, toMinor } from '../utils/currencyUnits';

/**
 * 022 US3 (contracts/endpoints.md *Payments*): patient payments. Money arrives as 2-decimal strings, dates as `YYYY-MM-DD`.
 * Insurer money is not a payment method here (MVP v1.17 §12 rule 18) — it goes through insurer payments.
 */
export type PaymentMethod = 'cash' | 'card' | 'bank_transfer' | 'other';
export type RefundKind = 'credit_due' | 'payment_error';
export const PAYMENT_METHODS: readonly PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'other'];

export interface PaymentPerson {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface Payment {
  id: string;
  invoice_id: string;
  patient_id: string;
  payment_number: string;
  kind: 'payment' | 'refund';
  refund_of_payment_id: string | null;
  amount: string;
  payment_method: string;
  payment_date: string;
  reference_number: string | null;
  notes: string | null;
  refund_reason: string | null;
  refund_kind?: RefundKind | null;
  status: string;
  received_by: string;
  created_at: string;
}

/** What `POST /invoices/:id/payments` answers: the payment and where the invoice stands after it. */
export interface RecordedPayment extends Payment {
  invoice: { id: string; status: string; patient_balance: string };
}

/** One row of `GET /payments`. */
export interface PaymentRow extends Payment {
  /** What was refunded of this payment so far (0.00 on a refund row). */
  refunded: string;
  invoice_number: string | null;
  invoice_status: string;
  patient: PaymentPerson & { patient_number: string };
  received_by_user: PaymentPerson;
}

export interface PaymentQuery {
  from?: string;
  to?: string;
  method?: string;
  kind?: 'payment' | 'refund';
  received_by?: string;
  patient_id?: string;
  invoice_id?: string;
  skip?: number;
  take?: number;
}

export interface PaymentPage {
  items: PaymentRow[];
  total: number;
  skip: number;
  take: number;
}

export interface PaymentInput {
  amount: string | number;
  payment_method: PaymentMethod;
  payment_date?: string | null;
  reference_number?: string | null;
  notes?: string | null;
}

const clean = (q: PaymentQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));

export const list = async (query: PaymentQuery = {}): Promise<PaymentPage> => (await api.get<PaymentPage>('/payments', { params: clean(query) })).data;

/** Payments Create: takes a payment on an issued invoice (at most its patient balance). */
export const create = async (invoiceId: string, input: PaymentInput, idempotencyKey?: string): Promise<RecordedPayment> =>
  (await api.post<RecordedPayment>(`/invoices/${invoiceId}/payments`, input, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined)).data;

export interface RefundInput {
  amount: string | number;
  reason: string;
  refund_kind?: RefundKind;
  idempotency_key?: string;
}

export interface RefundApprovalRequest {
  id: string;
  request_type: 'refund';
  status: 'pending' | 'approved_pending_execution' | 'executed' | 'rejected' | 'withdrawn' | 'expired' | 'invalidated' | 'execution_failed';
  payload: { payment_id: string; invoice_id: string; amount: string; reason: string; refund_kind: RefundKind };
  invoice_id: string | null;
  expires_at: string;
  requester_id: string;
  requester: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
  invoice: { invoice_number: string; patient: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } } | null;
  created_at: string;
}

export type RefundSubmission = RecordedPayment | { approval_request: Pick<RefundApprovalRequest, 'id' | 'request_type' | 'status' | 'expires_at'> & { amount: string; replayed: boolean } };

/** Refund immediately where permitted, or submit an immutable visit-team approval request in strict mode. */
export const refund = async (paymentId: string, input: RefundInput): Promise<RefundSubmission> =>
  (await api.post<RefundSubmission>(`/payments/${paymentId}/refund`, input)).data;

export const refundApprovalRequests = async (mine = false): Promise<RefundApprovalRequest[]> =>
  (await api.get<RefundApprovalRequest[]>(`/payments/refund-requests${mine ? '/mine' : ''}`)).data;

export const decideRefundRequest = async (id: string, action: 'approve' | 'decline' | 'withdraw', reason?: string) =>
  (await api.post(`/payments/refund-requests/${id}/${action}`, reason ? { reason } : {})).data;

/** v1.63.12 (MVP §12 rule 46): an insurance company on the ticket. */
export interface TicketCompany {
  name: string;
  name_ar: string | null;
}

/**
 * v1.63.12 (MVP §12 rule 46): what `GET /payments/:id/ticket` answers - the data of the 80 mm *Payment receipt* of one payment or
 * refund (mirror of `buildTicket` in `payment.ticket.ts`). Money arrives as decimal strings in the clinic currency's own digits; every
 * figure is the invoice's stored one; the breakdown carries only the lines that exist (a null block is not printed).
 */
export interface PaymentTicket {
  kind: 'payment' | 'refund';
  organization: { name: string; name_ar: string | null; tax_id: string | null; license_number: string | null };
  currency: string;
  visit: { ticket_number: number | null; room: string | null };
  /** The visit's (or plan's, or appointment's) doctor, with the licence number when there is one; null when the invoice has none. */
  doctor: (PaymentPerson & { license_number: string | null }) | null;
  patient: PaymentPerson & { patient_number: string };
  payment: {
    id: string;
    payment_number: string;
    method: string;
    amount: string;
    reference_number: string | null;
    /** `YYYY-MM-DD` the payment is dated. */
    payment_date: string;
    /** `YYYY-MM-DD` / `HH:mm` in the clinic's zone: when the row was actually made. */
    collected_date: string;
    collected_time: string;
    /** The payment date differs from the day it was collected. */
    back_dated: boolean;
  };
  received_by: PaymentPerson & { employee_number: string | null };
  /** `check_in`: the check-in invoice (no visit yet) - printed as *Check-in fee* when it has no number. */
  invoice: { id: string; invoice_number: string | null; check_in: boolean };
  breakdown: {
    total: string;
    discount: { type: 'fixed' | 'percentage'; value: string } | null;
    /** A percentage as a two-decimal string ("10.00"). */
    file_discount: { pct: string; company: TicketCompany | null } | null;
    insurer: { amount: string; copay_pct: string | null; company: TicketCompany | null } | null;
    patient_share: string;
  };
  standing: { paid_so_far: string; remaining: string };
  /** The invoice's own QR (the signed document's, else the basic one); `test` marks a sandbox document. Null: no QR is drawn. */
  qr: { text: string; test: boolean } | null;
}

/** Payments Read: the data of the collection ticket of one payment or refund. */
export const ticket = async (paymentId: string): Promise<PaymentTicket> => (await api.get<PaymentTicket>(`/payments/${paymentId}/ticket`)).data;

/**
 * What can still be refunded of a payment: its amount less what the server says was refunded of it (the refund rows may not
 * be on the same page). The server checks again.
 */
export const refundableOf = (payment: { amount: string; refunded?: string | null }, digits = 2): string =>
  // 045 (MVP v1.43 §12 rule 36): in the clinic currency's minor units (fils for KWD).
  fromMinor(Math.max(0, toMinor(payment.amount, digits) - toMinor(payment.refunded ?? 0, digits)), digits);
