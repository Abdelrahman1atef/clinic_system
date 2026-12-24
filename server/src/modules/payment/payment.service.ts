import { announceVisitActivity } from '../../shared/visit-activity';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import { invalidateDashboard } from '../../shared/cache';
import { holdCurrency } from '../../shared/currency-lock';
import { lockCustody } from '../../shared/custody-lock';
import { capturePatientAdvanceApplication, capturePatientAdvanceMovement, capturePatientAdvanceRefund, capturePatientAdvanceReversal, capturePatientPaymentMovement } from '../accounting/accounting.service';
import { recordWithin } from '../audit/audit.service';

import { money } from '../../shared/money';
import { personRef } from '../../shared/person';
import { nextSequenceTx, padSequence } from '../../shared/sequence';
import { addDays, isoDate, parseDate } from '../../shared/time';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as invoiceService from '../invoice/invoice.service';
import * as repo from './payment.repository';
import { buildTicket } from './payment.ticket';
import { runDocumentsOf } from '../../shared/einvoice-hooks';
import { BACKDATE_FREE_DAYS, IDEMPOTENCY_KEEP_MS, PAYABLE_STATUSES, PAYMENT_PREFIX, REFUND_KINDS } from './payment.constants';
import { createHash } from 'node:crypto';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { fromUnits, toUnits } from '../../shared/currency-context';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { lockActiveEpisodeMember, lockCareEpisode } from '../care-episode/care-episode.lock';

type PaymentEpisode = { id: string; revision: number; responsible_receptionist_id: string | null; linked: boolean };

/** In strict mode, ordinary patient collection belongs to the assigned desk, not to a finance grant. */
const lockPaymentEpisode = async (tx: invoiceRepo.Tx, invoiceId: string, actor: Actor): Promise<PaymentEpisode | null> => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') return null;
  const rows = await tx.$queryRaw<PaymentEpisode[]>`
    SELECT ce.id, ce.revision, ce.responsible_receptionist_id,
      (i.encounter_id IS NOT NULL OR i.appointment_id IS NOT NULL OR tp.encounter_id IS NOT NULL) AS linked
    FROM invoices i
    LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id
    LEFT JOIN care_episodes ce ON ce.encounter_id = i.encounter_id OR ce.appointment_id = i.appointment_id OR ce.encounter_id = tp.encounter_id
    WHERE i.organization_id = ${actor.organization_id}::uuid AND i.id = ${invoiceId}::uuid`;
  if (rows.length > 1) throw conflict('errors.care_episode_assignment_required');
  const episode = rows[0];
  if (!episode) return null;
  if (!episode.linked) return null;
  if (!episode.id || !(await lockCareEpisode(tx, episode.id))) throw conflict('errors.care_episode_assignment_required');
  const current = await tx.$queryRaw<PaymentEpisode[]>`
    SELECT ce.id, ce.revision, ce.responsible_receptionist_id,
      (i.encounter_id IS NOT NULL OR i.appointment_id IS NOT NULL OR tp.encounter_id IS NOT NULL) AS linked
    FROM invoices i LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id
    LEFT JOIN care_episodes ce ON ce.encounter_id = i.encounter_id OR ce.appointment_id = i.appointment_id OR ce.encounter_id = tp.encounter_id
    WHERE i.organization_id = ${actor.organization_id}::uuid AND i.id = ${invoiceId}::uuid`;
  if (current.length !== 1 || current[0].id !== episode.id || current[0].revision !== episode.revision
    || current[0].responsible_receptionist_id !== actor.id
    || !(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) {
    throw conflict('errors.care_episode_assignment_required');
  }
  return current[0];
};

/**
 * 022 US3 (MVP v1.17 §12 rules 8, 18, 19, §21 Billing 1): patient payments. The invoice row is locked for the
 * transaction, so two payments at once cannot together exceed the patient balance; the status follows through
 * `invoiceService.settle`.
 */

export type Actor = invoiceService.Actor;
/** The two grants this endpoint judges by: can the caller read the invoice at all, and is their payments read whole or own-only. */
export interface TicketAccess {
  invoiceRead: 'all' | 'summary' | 'none';
  paymentsRead: 'own' | 'all';
}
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
  refund_kind: p.refund_kind,
  settlement_id: p.settlement_id,
  status: p.status,
  received_by: p.received_by,
  created_at: p.created_at,
});

const announcePayment = (
  payment: repo.PaymentRow,
  branch_id: string,
  ctx: Awaited<ReturnType<typeof invoiceRepo.findPaymentActivityContext>>,
  actor: Actor,
) => {
  const appointment = ctx.encounter?.appointment ?? ctx.appointment;
  return announceVisitActivity({
    kind: payment.kind === 'refund' ? 'refund' : 'payment',
    organization_id: actor.organization_id, branch_id, patient_id: payment.patient_id, actor_id: actor.id,
    provider_id: ctx.encounter?.provider_id ?? ctx.treatment_plan?.provider_id ?? ctx.appointment?.provider_id ?? null,
    appointment_id: appointment?.id, day: appointment ? isoDate(appointment.date) : undefined,
    event_key: `visit-activity:payment:${payment.id}`,
  });
};

export interface PaymentInput {
  amount: number | string;
  payment_method: 'cash' | 'card' | 'bank_transfer' | 'other';
  payment_date?: string | null;
  /** Audit C5-19: why a payment is dated more than a week back (full-scope Payments only). */
  date_reason?: string | null;
  reference_number?: string | null;
  notes?: string | null;
}

/**
 * Audit C5-19 (owner decision D5): never in the future; today or up to a week back for any Payments Create holder; older needs a
 * full-scope grant and a reason, which is kept in the payment's notes (every back-dated row stays flagged in the collections reads).
 */
const assertPaymentDate = (input: PaymentInput, today: string, fullScope: boolean) => {
  const date = input.payment_date;
  if (!date) return;
  if (date > today) throw new AppError(422, 'billing.payment_date_future', [{ field: 'payment_date', key: 'billing.payment_date_future' }]);
  if (date >= addDays(today, -BACKDATE_FREE_DAYS)) return;
  if (!fullScope) throw forbidden();
  if (!input.date_reason?.trim()) throw new AppError(422, 'validation.required', [{ field: 'date_reason', key: 'validation.required' }]);
};

const isUniqueViolation = (error: unknown) => !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002';

/** Audit FIN-13 (D6): what a key stands for - the invoice and the request's own fields (amounts compared in minor units). */
const requestHash = (invoiceId: string, input: PaymentInput) =>
  createHash('sha256')
    .update(JSON.stringify(['patient', invoiceId, toUnits(input.amount), input.payment_method, input.payment_date || null, input.reference_number || null, input.notes || null]))
    .digest('hex');

export interface PatientAdvanceInput {
  amount: number | string;
  payment_method: 'cash' | 'card' | 'bank_transfer' | 'other';
  received_on?: string | null;
  reference_number?: string | null;
  notes?: string | null;
}

/** Receive cash before an invoice exists; the accounting offset is patient-advance liability. */
export const createPatientAdvance = async (patientId: string, input: PatientAdvanceInput, actor: Actor, idempotencyKey?: string) => {
  const today = await invoiceService.organizationToday(actor.organization_id);
  const receivedOn = input.received_on || today;
  if (receivedOn > today) throw new AppError(422, 'billing.payment_date_future');
  const hash = createHash('sha256').update(JSON.stringify([
    'advance', patientId, toUnits(input.amount), input.payment_method, receivedOn, input.reference_number || null, input.notes || null,
  ])).digest('hex');
  const advance = await invoiceRepo.transaction(async (tx) => {
    const patient = await invoiceRepo.findPatient(patientId, actor.organization_id, tx);
    if (!patient || patient.status !== 'active' || !worksIn(patient.branch_id)) throw notFound('patients.not_found');
    await holdCurrency(tx, actor.organization_id);
    const receivedAt = await lockCustody(tx, actor.organization_id, actor.id, patient.branch_id);
    if (idempotencyKey) {
      const replay = await tx.patientAdvance.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: idempotencyKey } });
      if (replay) {
        if (replay.idempotency_hash === hash && replay.patient_id === patient.id) return replay;
        throw conflict('billing.idempotency_key_reused');
      }
    }
    const sequence = await nextSequenceTx(tx, actor.organization_id, 'patient_advance');
    const advance = await tx.patientAdvance.create({ data: {
      organization_id: actor.organization_id, branch_id: patient.branch_id, patient_id: patient.id,
      receipt_number: `ADV-${padSequence(sequence)}`, amount: money(input.amount), payment_method: input.payment_method,
      received_on: parseDate(receivedOn), reference_number: input.reference_number || null, notes: input.notes || null,
      received_by: actor.id, created_at: receivedAt, idempotency_key: idempotencyKey || null,
      idempotency_hash: idempotencyKey ? hash : null,
    } });
    await capturePatientAdvanceMovement(tx, advance, patient.branch_id);
    await recordWithin(tx, {
      organization_id: actor.organization_id, user_id: actor.id, action: 'create', entity_type: 'patient_advance', entity_id: advance.id,
      description: `patient.advance.received ${advance.receipt_number}`,
      changes: { amount: { before: null, after: advance.amount.toString() }, patient_id: { before: null, after: patient.id } },
    });
    return advance;
  });
  return {
    id: advance.id, patient_id: advance.patient_id, branch_id: advance.branch_id, receipt_number: advance.receipt_number,
    amount: moneyOf(advance.amount), payment_method: advance.payment_method, received_on: isoDate(advance.received_on),
    reference_number: advance.reference_number, notes: advance.notes, received_by: advance.received_by, created_at: advance.created_at,
  };
};

export async function applyPatientAdvance(advanceId: string, input: { invoice_id: string; amount: number | string }, actor: Actor, idempotencyKey: string) {
  advanceId = advanceId.toLowerCase();
  const amountMinor = toUnits(input.amount);
  const invoiceId = input.invoice_id.toLowerCase();
  const hash = createHash('sha256').update(JSON.stringify(['advance_application', advanceId, invoiceId, amountMinor])).digest('hex');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const result = await invoiceRepo.transaction(async (tx) => {
    await lockPaymentEpisode(tx, invoiceId, actor);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['advance-application', actor.organization_id, idempotencyKey])}, 0))`;
    const replay = await tx.patientAdvanceApplication.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: idempotencyKey } });
    if (replay) {
      if (replay.idempotency_hash !== hash || replay.advance_id !== advanceId || replay.invoice_id !== invoiceId) throw conflict('billing.idempotency_key_reused');
      const current = await invoiceRepo.findPlain(tx, invoiceId);
      return { replay, invoice: current, replayed: true };
    }
    await tx.$queryRaw`SELECT id FROM patient_advances WHERE organization_id = ${actor.organization_id}::uuid AND id = ${advanceId}::uuid FOR UPDATE`;
    const advance = await tx.patientAdvance.findFirst({ where: { id: advanceId, organization_id: actor.organization_id } });
    if (!advance || !worksIn(advance.branch_id)) throw notFound('billing.payment_not_found');
    const locked = await invoiceRepo.lock(tx, invoiceId, actor.organization_id);
    if (!locked || !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    await lockPaymentEpisode(tx, invoiceId, actor);
    const invoice = await invoiceRepo.findPlain(tx, invoiceId);
    if (invoice.patient_id !== advance.patient_id || !['issued', 'partially_paid', 'paid', 'overdue'].includes(invoice.status)) {
      throw conflict('billing.settlement_credit_unavailable');
    }
    const used = await tx.patientAdvanceApplication.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } });
    const settled = await invoiceService.settle(tx, invoice.id);
    const available = toUnits(advance.amount.toString()) - toUnits(used._sum.amount?.toString() ?? '0');
    if (amountMinor <= 0 || amountMinor > available || amountMinor > toUnits(settled.patient_balance)) {
      throw new AppError(422, 'billing.settlement_credit_unavailable');
    }
    const application = await tx.patientAdvanceApplication.create({ data: {
      organization_id: actor.organization_id, advance_id: advance.id, invoice_id: invoice.id, actor_id: actor.id,
      amount: money(input.amount), applied_on: parseDate(today), idempotency_key: idempotencyKey, idempotency_hash: hash,
    }, include: { advance: { select: { branch_id: true } }, invoice: { select: { id: true, branch_id: true, patient_id: true } } } });
    await capturePatientAdvanceApplication(tx, application);
    await invoiceService.settle(tx, invoice.id);
    await recordWithin(tx, {
      organization_id: actor.organization_id, user_id: actor.id, branch_id: invoice.branch_id,
      action: 'create', entity_type: 'patient_advance_application', entity_id: application.id,
      description: `patient.advance.applied ${application.id}`,
      changes: { advance_id: { before: null, after: advance.id }, invoice_id: { before: null, after: invoice.id }, amount: { before: null, after: application.amount.toString() } },
    });
    return { replay: application, invoice: await invoiceRepo.findPlain(tx, invoice.id), replayed: false };
  });
  await invalidateDashboard(actor.organization_id, result.invoice.branch_id);
  return { id: result.replay.id, advance_id: result.replay.advance_id, invoice_id: result.replay.invoice_id,
    amount: moneyOf(result.replay.amount), applied_on: isoDate(result.replay.applied_on),
    invoice: { id: result.invoice.id, status: result.invoice.status, patient_balance: moneyOf(result.invoice.patient_balance) }, replayed: result.replayed };
}

export async function refundPatientAdvance(advanceId: string, input: { amount: number | string; payment_method: 'cash' | 'card' | 'bank_transfer' | 'other'; reason: string }, actor: Actor, idempotencyKey: string) {
  advanceId = advanceId.toLowerCase();
  const amountMinor = toUnits(input.amount);
  const hash = createHash('sha256').update(JSON.stringify(['advance_refund', advanceId, amountMinor, input.payment_method, input.reason.trim()])).digest('hex');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const outcome = await invoiceRepo.transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['advance-refund', actor.organization_id, idempotencyKey])}, 0))`;
    const replay = await tx.patientAdvanceRefund.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: idempotencyKey } });
    if (replay) {
      if (replay.idempotency_hash === hash && replay.advance_id === advanceId) return { refund: replay, branch_id: null as string | null, replayed: true };
      throw conflict('billing.idempotency_key_reused');
    }
    await tx.$queryRaw`SELECT id FROM patient_advances WHERE organization_id = ${actor.organization_id}::uuid AND id = ${advanceId}::uuid FOR UPDATE`;
    const advance = await tx.patientAdvance.findFirst({ where: { id: advanceId, organization_id: actor.organization_id } });
    if (!advance || !worksIn(advance.branch_id)) throw notFound('billing.payment_not_found');
    if (amountMinor <= 0) throw new AppError(422, 'validation.invalid_value');
    await lockCustody(tx, actor.organization_id, actor.id, advance.branch_id);
    const [applied, refunded] = await Promise.all([
      tx.patientAdvanceApplication.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } }),
      tx.patientAdvanceRefund.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } }),
    ]);
    const reversed = await tx.patientAdvanceReversal.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } });
    const available = toUnits(advance.amount.toString()) - toUnits(applied._sum.amount?.toString() ?? '0') - toUnits(refunded._sum.amount?.toString() ?? '0') - toUnits(reversed._sum.amount?.toString() ?? '0');
    if (amountMinor > available) throw new AppError(422, 'billing.refund_exceeds');
    const created = await tx.patientAdvanceRefund.create({ data: {
      organization_id: actor.organization_id, advance_id: advance.id, actor_id: actor.id, amount: money(input.amount),
      payment_method: input.payment_method, reason: input.reason.trim(), refunded_on: parseDate(today),
      idempotency_key: idempotencyKey, idempotency_hash: hash,
    } });
    await capturePatientAdvanceRefund(tx, created, advance.branch_id);
    await recordWithin(tx, {
      organization_id: actor.organization_id, user_id: actor.id, branch_id: advance.branch_id,
      action: 'create', entity_type: 'patient_advance_refund', entity_id: created.id,
      description: `patient.advance.refunded ${advance.id}`,
      changes: { advance_id: { before: null, after: advance.id }, amount: { before: null, after: created.amount.toString() }, reason: { before: null, after: created.reason } },
    });
    return { refund: created, branch_id: advance.branch_id, replayed: false };
  });
  if (outcome.branch_id) await invalidateDashboard(actor.organization_id, outcome.branch_id);
  const refund = outcome.refund;
  return { id: refund.id, advance_id: refund.advance_id, amount: moneyOf(refund.amount), payment_method: refund.payment_method,
    reason: refund.reason, refunded_on: isoDate(refund.refunded_on), replayed: outcome.replayed };
}

/** Correct an advance receipt without mutating the receipt; only still-available value may be reversed. */
export async function reversePatientAdvance(advanceId: string, input: { amount: number | string; reason: string }, actor: Actor, idempotencyKey: string) {
  advanceId = advanceId.toLowerCase();
  const amountMinor = toUnits(input.amount);
  const reason = input.reason.trim();
  const hash = createHash('sha256').update(JSON.stringify(['advance_reversal', advanceId, amountMinor, reason])).digest('hex');
  const today = await invoiceService.organizationToday(actor.organization_id);
  const result = await invoiceRepo.transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['advance-reversal', actor.organization_id, idempotencyKey])}, 0))`;
    const replay = await tx.patientAdvanceReversal.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: idempotencyKey } });
    if (replay) {
      if (replay.idempotency_hash !== hash || replay.advance_id !== advanceId) throw conflict('billing.idempotency_key_reused');
      return { reversal: replay, branch_id: null as string | null, replayed: true };
    }
    await tx.$queryRaw`SELECT id FROM patient_advances WHERE organization_id = ${actor.organization_id}::uuid AND id = ${advanceId}::uuid FOR UPDATE`;
    const advance = await tx.patientAdvance.findFirst({ where: { id: advanceId, organization_id: actor.organization_id } });
    if (!advance || !worksIn(advance.branch_id)) throw notFound('billing.payment_not_found');
    if (amountMinor <= 0) throw new AppError(422, 'validation.invalid_value');
    await lockCustody(tx, actor.organization_id, actor.id, advance.branch_id);
    const [applications, refunds, reversals] = await Promise.all([
      tx.patientAdvanceApplication.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } }),
      tx.patientAdvanceRefund.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } }),
      tx.patientAdvanceReversal.aggregate({ where: { organization_id: actor.organization_id, advance_id: advance.id }, _sum: { amount: true } }),
    ]);
    const available = toUnits(advance.amount.toString()) - toUnits(applications._sum.amount?.toString() ?? '0')
      - toUnits(refunds._sum.amount?.toString() ?? '0') - toUnits(reversals._sum.amount?.toString() ?? '0');
    if (amountMinor > available) throw conflict('billing.settlement_credit_unavailable');
    const reversal = await tx.patientAdvanceReversal.create({ data: { organization_id: actor.organization_id, advance_id: advance.id,
      actor_id: actor.id, amount: money(input.amount), reason, reversed_on: parseDate(today), idempotency_key: idempotencyKey, idempotency_hash: hash } });
    await capturePatientAdvanceReversal(tx, reversal, { branch_id: advance.branch_id, payment_method: advance.payment_method });
    await recordWithin(tx, { organization_id: actor.organization_id, user_id: actor.id, branch_id: advance.branch_id,
      action: 'create', entity_type: 'patient_advance_reversal', entity_id: reversal.id,
      description: `patient.advance.reversed ${advance.receipt_number}`,
      changes: { advance_id: { before: null, after: advance.id }, amount: { before: null, after: reversal.amount.toString() }, reason: { before: null, after: reason } } });
    return { reversal, branch_id: advance.branch_id, replayed: false };
  });
  if (result.branch_id) await invalidateDashboard(actor.organization_id, result.branch_id);
  return { id: result.reversal.id, advance_id: result.reversal.advance_id, amount: moneyOf(result.reversal.amount),
    reason: result.reversal.reason, reversed_on: isoDate(result.reversal.reversed_on), replayed: result.replayed };
}

/**
 * `POST /invoices/:id/payments`. 039 (MVP v1.35 §12 rule 33): a check-in invoice paid per the clinic's rule admits its patient.
 * Audit FIN-13 (owner decision D6): with an `Idempotency-Key` the same key + the same request replays the first payment (nothing is
 * recorded twice), the same key + another request is 409 `billing.idempotency_key_reused`; a key is kept 24 h.
 */
export const createPayment = async (invoiceId: string, input: PaymentInput, actor: Actor, meta: RequestMeta = invoiceService.NO_META, idempotencyKey?: string, fullScope = false) => {
  const today = await invoiceService.organizationToday(actor.organization_id);
  assertPaymentDate(input, today, fullScope);
  const hash = idempotencyKey ? requestHash(invoiceId, input) : null;
  let payment;
  try {
    payment = await recordPayment(invoiceId, input, actor, today, idempotencyKey ?? null, hash);
  } catch (error) {
    // Two different invoices racing for one key: the unique index let one through.
    if (idempotencyKey && isUniqueViolation(error)) throw conflict('billing.idempotency_key_reused');
    throw error;
  }
  if (payment.replayed) return { ...presentPayment(payment.created), invoice: { id: invoiceId, status: payment.settled.status, patient_balance: payment.settled.patient_balance } };
  // 025 (research R7, FR-032): the branch's dashboard shows the payment at its next read.
  await invalidateDashboard(actor.organization_id, payment.branch_id);
  await invoiceService.admitIfPaid(invoiceId, actor, meta, true);
  if (payment.activity) await announcePayment(payment.created, payment.branch_id, payment.activity, actor);
  return { ...presentPayment(payment.created), invoice: { id: invoiceId, status: payment.settled.status, patient_balance: payment.settled.patient_balance } };
};

const recordPayment = async (invoiceId: string, input: PaymentInput, actor: Actor, today: string, idempotencyKey: string | null, hash: string | null) => {
  return invoiceRepo.transaction(async (tx) => {
    await lockPaymentEpisode(tx, invoiceId, actor);
    const locked = await invoiceRepo.lock(tx, invoiceId, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    await lockPaymentEpisode(tx, invoiceId, actor);
    // F1 (audit C5-20): the first payment locks the currency - a currency change in flight finishes first (shared/currency-lock.ts).
    await holdCurrency(tx, actor.organization_id);
    // v1.63.13 (§12 rule 47): the cashier's custody lock - this row and a cash count of the cashier are serialised; the row is stamped with the instant read under it.
    const recordedAt = await lockCustody(tx, actor.organization_id, actor.id, locked.branch_id);
    // The invoice is locked, so two requests for one invoice and key are serialised: the second one finds the first one's payment.
    if (idempotencyKey) {
      const seen = await repo.findByIdempotencyKey(tx, actor.organization_id, idempotencyKey);
      if (seen) {
        if (Date.now() - seen.created_at.getTime() > IDEMPOTENCY_KEEP_MS) await repo.clearIdempotencyKey(tx, seen.id);
        else if (seen.idempotency_hash === hash && seen.invoice_id === invoiceId) {
          const settled = await invoiceRepo.findPlain(tx, invoiceId);
          return { created: seen, settled: { status: settled.status, patient_balance: fromUnits(toUnits(settled.patient_balance.toString())) }, branch_id: locked.branch_id, activity: null, replayed: true };
        } else {
          // Another invoice's payment is never answered: of a branch the caller does not work in it does not exist for them.
          const elsewhere = await invoiceRepo.findPlain(tx, seen.invoice_id);
          if (!worksIn(elsewhere.branch_id)) throw notFound('billing.invoice_not_found');
          throw conflict('billing.idempotency_key_reused');
        }
      }
    }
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
      notes: input.date_reason?.trim() && input.payment_date && input.payment_date < addDays(today, -BACKDATE_FREE_DAYS) ? [input.notes, `Back-dated: ${input.date_reason.trim()}`].filter(Boolean).join(' — ') : input.notes || null,
      received_by: actor.id,
      created_at: recordedAt,
      idempotency_key: idempotencyKey,
      idempotency_hash: hash,
    });
    await capturePatientPaymentMovement(tx, created, locked.branch_id);
    const settled = await invoiceService.settle(tx, invoice.id);
    const activity = await invoiceRepo.findPaymentActivityContext(tx, invoiceId, actor.organization_id);
    return { created, settled, branch_id: locked.branch_id, activity, replayed: false };
  });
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

export const listPatientAdvances = async (q: ListQuery, actor: Actor, scope: ListScope) => {
  const branchIds = allowedBranchIds();
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const where: import('@prisma/client').Prisma.PatientAdvanceWhereInput = {
    organization_id: actor.organization_id,
    ...(scope === 'all' ? {} : { received_by: actor.id }),
    ...(branchIds ? { branch_id: { in: [...branchIds] } } : {}),
    ...(q.patient_id ? { patient_id: q.patient_id } : {}),
    ...(q.received_by && scope === 'all' ? { received_by: q.received_by } : {}),
    ...(q.from || q.to ? { received_on: { ...(q.from ? { gte: parseDate(q.from) } : {}), ...(q.to ? { lte: parseDate(q.to) } : {}) } } : {}),
  };
  const rows = await repo.listAdvances(where, skip, take);
  const eventRows = rows.length ? await repo.listAdvancePostingEvents(actor.organization_id, rows.map((row) => row.id)) : [];
  const postingByAdvance = new Map<string, (typeof eventRows)[number]>();
  for (const event of eventRows) if (!postingByAdvance.has(event.source_id)) postingByAdvance.set(event.source_id, event);
  const items = rows.map((row) => {
    const applied = row.applications.reduce((sum, item) => sum + toUnits(item.amount.toString()), 0);
    const refunded = row.refunds.reduce((sum, item) => sum + toUnits(item.amount.toString()), 0);
    const reversed = row.reversals.reduce((sum, item) => sum + toUnits(item.amount.toString()), 0);
    const amount = toUnits(row.amount.toString());
    return { id: row.id, receipt_number: row.receipt_number, patient: row.patient, patient_id: row.patient_id, branch_id: row.branch_id,
      amount: moneyOf(row.amount), available: fromUnits(amount - applied - refunded - reversed), applied: fromUnits(applied),
      refunded: fromUnits(refunded), reversed: fromUnits(reversed), payment_method: row.payment_method, received_on: isoDate(row.received_on),
      reference_number: row.reference_number, received_by: row.received_by,
      posting_status: postingByAdvance.get(row.id)?.status ?? 'not_captured', posting_error_code: postingByAdvance.get(row.id)?.last_error_code ?? null,
      applications: row.applications.map((movement) => ({ id: movement.id, invoice_id: movement.invoice_id, invoice_number: movement.invoice.invoice_number,
        amount: moneyOf(movement.amount), applied_on: isoDate(movement.applied_on) })),
      refunds: row.refunds.map((movement) => ({ id: movement.id, amount: moneyOf(movement.amount), reason: movement.reason, refunded_on: isoDate(movement.refunded_on) })),
      reversals: row.reversals.map((movement) => ({ id: movement.id, amount: moneyOf(movement.amount), reason: movement.reason, reversed_on: isoDate(movement.reversed_on) })) };
  });
  return { items, total: items.length, skip, take };
};

export interface RefundInput {
  amount: number | string;
  reason: string;
  refund_kind?: (typeof REFUND_KINDS)[number] | null;
}

/** 066: also used by a settlement, after the caller has locked its source invoice. */
export const refundWithin = async (
  tx: repo.Tx, original: repo.PaymentRow, input: RefundInput, actor: Actor, today: string, branchId: string,
  settlementId?: string,
) => {
  const amount = toUnits(input.amount);
  const refundKind = input.refund_kind ?? 'credit_due';
  // v1.63.13 (§12 rule 47): the refunder's custody owns the movement, using the recording instant.
  const recordedAt = await lockCustody(tx, actor.organization_id, actor.id, branchId);
  const refundable = toUnits(original.amount.toString()) - toUnits(await repo.sumRefunded(tx, original.id));
  if (amount > refundable) throw new AppError(422, 'billing.refund_exceeds', [{ field: 'amount', key: 'billing.refund_exceeds' }]);
  // 066 (§12 rule 49): only an explicit payment correction may leave the patient owing more.
  if (refundKind === 'credit_due') {
    const invoice = await invoiceRepo.findPlain(tx, original.invoice_id);
    if (amount > -toUnits(invoice.patient_balance.toString())) {
      throw new AppError(409, 'billing.refund_creates_debt', { code: 'billing.refund_creates_debt' });
    }
  }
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
    refund_kind: refundKind,
    settlement_id: settlementId,
    received_by: actor.id,
    created_at: recordedAt,
  });
  await capturePatientPaymentMovement(tx, created, branchId);
  const settled = await invoiceService.settle(tx, original.invoice_id);
  return { created, settled };
};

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
    const activity = await invoiceRepo.findPaymentActivityContext(tx, original.invoice_id, actor.organization_id);
    return { ...(await refundWithin(tx, original, input, actor, today, locked.branch_id)), branch_id: locked.branch_id, activity };
  });
  await invalidateDashboard(actor.organization_id, result.branch_id);
  await announcePayment(result.created, result.branch_id, result.activity, actor);
  return { ...presentPayment(result.created), invoice: { id: original.invoice_id, status: result.settled.status, patient_balance: result.settled.patient_balance } };
};

/**
 * v1.63.12 (MVP §12 rule 46): `GET /payments/:id/ticket` - everything the 80 mm *Payment receipt* of one payment prints.
 *
 * **Who may read it - the Owner's rule of 24 Dec:** a reader may print the ticket if they collected the payment, OR they can read the
 * invoice at all (a full or a summary read), OR their Payments Read is `all`; and in every case they must work in the branch the invoice
 * belongs to. This is WIDER than master for exactly one case - a summary invoice reader who is not the collector, whom master refused -
 * and that widening is deliberate, not an oversight.
 *
 * The refusals are distinct facts: a payment that is not in this organisation does not exist (`404`); one in a branch the reader does not
 * work in is not theirs to read (`403`, `billing.payment_branch_forbidden`); and a reader who satisfies none of the three arms gets the
 * same `404` a payment that is not there gets. The `404` this route used to answer for a payment on the reader's own screen was the
 * defect: it said the payment was missing when it was merely elsewhere.
 */
export const paymentTicket = async (id: string, actor: Actor, access: TicketAccess) => {
  // The Owner's rule (24 Dec): a reader may print the ticket if they collected the payment, OR they can read the invoice at all, OR
  // their Payments Read is `all`. A reader who satisfies none of the three gets the answer a payment outside this organisation gets.
  // This is WIDER than master for one case - a summary invoice reader who is not the collector, whom master refused - and that
  // widening is deliberate. Tenant and branch are unchanged above: another organisation is 404, another branch is 403.
  const row = await repo.findForTicket(id, actor.organization_id);
  if (!row) throw notFound('billing.payment_not_found');
  if (!worksIn(row.invoice.branch_id)) throw forbidden('billing.payment_branch_forbidden');
  const collected = row.received_by === actor.id;
  if (!collected && access.invoiceRead === 'none' && access.paymentsRead !== 'all') throw notFound('billing.payment_not_found');
  const documents = await runDocumentsOf(actor.organization_id, row.invoice.id);
  const document = documents.find((d) => d.kind === 'invoice' && d.buyer_kind === 'patient') ?? null;
  // The ticket shows what the invoice's own print shows: `payment.ticket.ts` draws the Phase 1 QR only when the invoice carries its
  // seller row, the same `einvoice_seller && einvoice_qr` rule `invoice.service` uses to build `phase1` for the PDF. The QR question
  // is left exactly as it was here: #446 records field visibility as undecided between the two owners, so this change does not settle it.
  return buildTicket(row, { documentQr: document ? { qr: document.qr, test: document.test } : null });
};
