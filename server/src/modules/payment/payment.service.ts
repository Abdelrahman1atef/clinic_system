import { AppError, conflict, notFound } from '../../shared/errors';
import { invalidateDashboard } from '../../shared/cache';

import { money } from '../../shared/money';
import { personRef } from '../../shared/person';
import { nextSequenceTx, padSequence } from '../../shared/sequence';
import { isoDate, parseDate } from '../../shared/time';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as invoiceService from '../invoice/invoice.service';
import * as repo from './payment.repository';
import { PAYABLE_STATUSES, PAYMENT_PREFIX } from './payment.constants';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { toUnits } from '../../shared/currency-context';

/**
 * 022 US3 (MVP v1.17 §12 rules 8, 18, 19, §21 Billing 1): patient payments. The invoice row is locked for the
 * transaction, so two payments at once cannot together exceed the patient balance; the status follows through
 * `invoiceService.settle`.
 */

export type Actor = invoiceService.Actor;
export type RequestMeta = invoiceService.RequestMeta;

const moneyOf = (d: { toString(): string }) => money(d.toString());

export const presentPayment = (p: repo.PaymentRow) => ({
  id: p.id,
  invoice_id: p.invoice_id,
  patient_id: p.patient_id,
  payment_number: p.payment_number,
  kind: p.kind,
  refund_of_payment_id: p.refund_of_payment_id,
  amount: moneyOf(p.amount),
  payment_method: p.payment_method,
  payment_date: isoDate(p.payment_date),
  reference_number: p.reference_number,
  notes: p.notes,
  refund_reason: p.refund_reason,
  status: p.status,
  received_by: p.received_by,
  created_at: p.created_at,
});

export interface PaymentInput {
  amount: number | string;
  payment_method: 'cash' | 'card' | 'bank_transfer' | 'other';
  payment_date?: string | null;
  reference_number?: string | null;
  notes?: string | null;
}

/** `POST /invoices/:id/payments`. 039 (MVP v1.35 §12 rule 33): a check-in invoice paid per the clinic's rule admits its patient. */
export const createPayment = async (invoiceId: string, input: PaymentInput, actor: Actor, meta: RequestMeta = invoiceService.NO_META) => {
  const today = await invoiceService.organizationToday(actor.organization_id);
  const payment = await invoiceRepo.transaction(async (tx) => {
    const locked = await invoiceRepo.lock(tx, invoiceId, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    if (locked.status === 'cancelled') throw conflict('billing.invoice_cancelled');
    if (!PAYABLE_STATUSES.includes(locked.status)) throw conflict('billing.payment_not_allowed');
    const invoice = await invoiceRepo.findPlain(tx, invoiceId);
    const amount = toUnits(input.amount);
    if (amount > toUnits(invoice.patient_balance.toString())) {
      throw new AppError(422, 'billing.payment_exceeds_balance', [{ field: 'amount', key: 'billing.payment_exceeds_balance' }]);
    }
    const sequence = await nextSequenceTx(tx, actor.organization_id, 'payment');
    const created = await repo.createPayment(tx, {
      organization_id: actor.organization_id,
      invoice_id: invoice.id,
      patient_id: invoice.patient_id,
      payment_number: `${PAYMENT_PREFIX}-${padSequence(sequence)}`,
      kind: 'payment',
      amount: money(input.amount),
      payment_method: input.payment_method,
      payment_date: parseDate(input.payment_date || today),
      reference_number: input.reference_number || null,
      notes: input.notes || null,
      received_by: actor.id,
    });
    const settled = await invoiceService.settle(tx, invoice.id);
    return { created, settled, branch_id: locked.branch_id };
  });
  // 025 (research R7, FR-032): the branch's dashboard shows the payment at its next read.
  await invalidateDashboard(actor.organization_id, payment.branch_id);
  await invoiceService.admitIfPaid(invoiceId, actor, meta);
  return { ...presentPayment(payment.created), invoice: { id: invoiceId, status: payment.settled.status, patient_balance: payment.settled.patient_balance } };
};

export interface ListQuery {
  from?: string;
  to?: string;
  method?: string;
  kind?: string;
  received_by?: string;
  patient_id?: string;
  invoice_id?: string;
  skip?: number;
  take?: number;
}

/**
 * 050 (MVP v1.48 §20 (a), FR-004): the Payments Read scope mapped explicitly — only `all` lists everyone's payments; `own` (a
 * Receptionist's) or any other narrower scope lists the reader's own in the work list.
 */
export type ListScope = 'all' | 'self';

/**
 * `GET /payments`: payments and refunds, newest first. 050 (MVP v1.48 §20 (a)): under a narrower scope the list without a patient
 * or an invoice holds only the rows the reader recorded; a patient's or an invoice's payments are their file and stay whole.
 */
export const listPayments = async (q: ListQuery, actor: Actor, scope: ListScope) => {
  const filters: repo.ListFilters = {
    organization_id: actor.organization_id,
    from: q.from ? parseDate(q.from) : undefined,
    to: q.to ? parseDate(q.to) : undefined,
    method: q.method,
    kind: q.kind,
    received_by: q.received_by,
    patient_id: q.patient_id,
    invoice_id: q.invoice_id,
    // 047 (MVP v1.45 §6 rule 35): a work list; a patient's or an invoice's payments are their file.
    branch_ids: q.patient_id || q.invoice_id ? undefined : allowedBranchIds(),
    own_receiver: scope === 'all' || q.patient_id || q.invoice_id ? undefined : actor.id,
  };
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const [rows, total] = await Promise.all([repo.findMany(filters, skip, take), repo.count(filters)]);
  return {
    items: rows.map((r) => ({
      ...presentPayment(r),
      /** What was refunded of this payment (0.00 on a refund row) — the refundable amount is `amount − refunded`. */
      refunded: invoiceService.refundedOf(r.refunds),
      invoice_number: r.invoice.invoice_number,
      invoice_status: r.invoice.status,
      patient: { ...personRef(r.patient), patient_number: r.patient.patient_number },
      received_by_user: personRef(r.receiver),
    })),
    total,
    skip,
    take,
  };
};

export interface RefundInput {
  amount: number | string;
  reason: string;
}

/**
 * `POST /payments/:id/refund` (rule 19, §21 Billing 2): a refund row against one payment, up to what was not refunded of it
 * yet. The invoice row is locked, so two refunds at once cannot together exceed the payment. Only the patient's paid amount
 * moves (the insurer balance is untouched); the invoice status follows through `settle`.
 */
export const refundPayment = async (paymentId: string, input: RefundInput, actor: Actor) => {
  const original = await repo.findPayment(paymentId, actor.organization_id);
  if (!original) throw notFound('billing.payment_not_found');
  if (original.kind !== 'payment') throw conflict('billing.payment_not_refundable');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const result = await invoiceRepo.transaction(async (tx) => {
    const locked = await invoiceRepo.lock(tx, original.invoice_id, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    const refundable = toUnits(original.amount.toString()) - toUnits(await repo.sumRefunded(tx, original.id));
    if (toUnits(input.amount) > refundable) throw new AppError(422, 'billing.refund_exceeds', [{ field: 'amount', key: 'billing.refund_exceeds' }]);
    const sequence = await nextSequenceTx(tx, actor.organization_id, 'payment');
    const created = await repo.createPayment(tx, {
      organization_id: actor.organization_id,
      invoice_id: original.invoice_id,
      patient_id: original.patient_id,
      payment_number: `${PAYMENT_PREFIX}-${padSequence(sequence)}`,
      kind: 'refund',
      refund_of_payment_id: original.id,
      amount: money(input.amount),
      payment_method: original.payment_method,
      payment_date: parseDate(today),
      refund_reason: input.reason,
      received_by: actor.id,
    });
    const settled = await invoiceService.settle(tx, original.invoice_id);
    return { created, settled, branch_id: locked.branch_id };
  });
  await invalidateDashboard(actor.organization_id, result.branch_id);
  return { ...presentPayment(result.created), invoice: { id: original.invoice_id, status: result.settled.status, patient_balance: result.settled.patient_balance } };
};
