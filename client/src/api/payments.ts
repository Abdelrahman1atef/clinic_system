import api from './client';
import { fromMinor, toMinor } from '../utils/currencyUnits';

/**
 * 022 US3 (contracts/endpoints.md *Payments*): patient payments. Money arrives as 2-decimal strings, dates as `YYYY-MM-DD`.
 * Insurer money is not a payment method here (MVP v1.17 §12 rule 18) — it goes through insurer payments.
 */
export type PaymentMethod = 'cash' | 'card' | 'bank_transfer' | 'other';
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
}

/** Payments Refund (022 US7): a refund row against one payment, at most what was not refunded of it yet. */
export const refund = async (paymentId: string, input: RefundInput): Promise<RecordedPayment> =>
  (await api.post<RecordedPayment>(`/payments/${paymentId}/refund`, input)).data;

/**
 * What can still be refunded of a payment: its amount less what the server says was refunded of it (the refund rows may not
 * be on the same page). The server checks again.
 */
export const refundableOf = (payment: { amount: string; refunded?: string | null }, digits = 2): string =>
  // 045 (MVP v1.43 §12 rule 36): in the clinic currency's minor units (fils for KWD).
  fromMinor(Math.max(0, toMinor(payment.amount, digits) - toMinor(payment.refunded ?? 0, digits)), digits);
