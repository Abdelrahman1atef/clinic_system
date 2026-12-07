import { AppError } from '../../shared/errors';
import { organizationsForJob } from '../../shared/jobs';
import { runAsOrganization } from '../../shared/request-context';
import prisma from '../../config/db';
import { claimDueSourceEvent } from './accounting.repository';
import {
  postInsurerAdjudication, postInsurerPaymentMovement, postInvoiceCreditMovement, postIssuedInvoice, postPatientAdvanceApplication, postPatientAdvanceRefund, postPatientPaymentMovement, postProcedureDelivery,
} from './accounting.service';
import { postStockMovement, postSupplierBill, postSupplierPayment, postSupplierReceipt } from './cost-postings';
import { postCostScheduleEvent } from './schedule-postings';
import { postCostScheduleEvent as postPayrollAccrual } from './schedule-postings';

export const ACCOUNTING_BATCH_SIZE = 50;
export const ACCOUNTING_MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

const retryDelay = (attempt: number) => Math.min(BASE_BACKOFF_MS * (2 ** Math.max(0, attempt - 1)), MAX_BACKOFF_MS);
const isPermanent = (error: unknown) => error instanceof AppError && error.status >= 400 && error.status < 500;
const safeErrorCode = (error: unknown) => error instanceof AppError
  ? error.status === 409 ? 'accounting_conflict' : error.status === 404 ? 'source_or_mapping_missing' : 'invalid_accounting_source'
  : 'accounting_processing_error';

/** Process durable source events in tenant-scoped transactions. */
export async function processAccountingBatch(options: { now?: Date; batchSize?: number } = {}) {
  const now = options.now ?? new Date();
  const batchSize = Math.max(1, Math.min(options.batchSize ?? ACCOUNTING_BATCH_SIZE, ACCOUNTING_BATCH_SIZE));
  const organizations = await organizationsForJob({
    where: { accounting_book: { is: { activated_at: { not: null } } } },
    select: { id: true, accounting_book: { select: { id: true } } },
  });
  let posted = 0;
  let review = 0;
  let deferred = 0;
  for (const organization of organizations) {
    const bookId = organization.accounting_book?.id;
    if (!bookId) continue;
    await runAsOrganization(organization.id, async () => {
      await prisma.accountingSourceEvent.updateMany({
        where: { organization_id: organization.id, book_id: bookId, status: 'pending', predecessor: { is: { status: 'review' } } },
        data: { status: 'review', next_attempt_at: null, last_error_code: 'predecessor_needs_review' },
      });
      for (let index = 0; index < batchSize; index += 1) {
        let claimedId: string | null = null;
        try {
          const outcome = await prisma.$transaction(async (tx) => {
            const event = await claimDueSourceEvent(tx, organization.id, bookId, now);
            if (!event) return null;
            claimedId = event.id;
            const attempt = event.attempt_count + 1;
            await tx.accountingSourceEvent.update({
              where: { organization_id_book_id_id: { organization_id: organization.id, book_id: bookId, id: event.id } },
              data: { attempt_count: attempt, last_attempt_at: now, last_error_code: null },
            });
            if (event.source_kind === 'procedure' && event.event_kind === 'delivery') {
              await postProcedureDelivery(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'patient_payment' && ['receipt', 'refund'].includes(event.event_kind)) {
              await postPatientPaymentMovement(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'patient_advance' && event.event_kind === 'movement') {
              const movement = (event.payload as Record<string, unknown>).movement_kind;
              if (movement === 'receipt') await postPatientPaymentMovement(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
              else if (movement === 'application') await postPatientAdvanceApplication(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
              else if (movement === 'refund' || movement === 'reversal') await postPatientAdvanceRefund(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
              else await tx.accountingSourceEvent.update({
                where: { organization_id_book_id_id: { organization_id: organization.id, book_id: bookId, id: event.id } },
                data: { status: 'review', last_error_code: 'unsupported_advance_movement', next_attempt_at: null },
              });
            } else if (event.source_kind === 'invoice' && event.event_kind === 'issued') {
              await postIssuedInvoice(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'invoice' && event.event_kind === 'movement') {
              await postInvoiceCreditMovement(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'insurer_payment' && event.event_kind === 'movement') {
              await postInsurerPaymentMovement(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'insurer_adjudication' && event.event_kind === 'decision') {
              await postInsurerAdjudication(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'supplier_receipt' && event.event_kind === 'received') {
              await postSupplierReceipt(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'supplier_bill' && event.event_kind === 'issued') {
              await postSupplierBill(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'supplier_payment' && event.event_kind === 'disbursement') {
              await postSupplierPayment(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'stock_movement' && event.event_kind === 'movement') {
              await postStockMovement(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (['cost_contract', 'fixed_asset', 'manual_entry', 'cash_disbursement'].includes(event.source_kind)) {
              await postCostScheduleEvent(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else if (event.source_kind === 'payroll' && event.event_kind === 'accrual') {
              await postPayrollAccrual(tx, { organizationId: organization.id, bookId, eventId: event.id, actorId: null });
            } else {
              await tx.accountingSourceEvent.update({
                where: { organization_id_book_id_id: { organization_id: organization.id, book_id: bookId, id: event.id } },
                data: { status: 'review', last_error_code: 'unsupported_source_event', next_attempt_at: null },
              });
            }
            const current = await tx.accountingSourceEvent.findUniqueOrThrow({
              where: { organization_id_book_id_id: { organization_id: organization.id, book_id: bookId, id: event.id } },
              select: { status: true },
            });
            return current.status;
          });
          if (outcome === 'posted') posted += 1;
          else if (outcome === 'review') review += 1;
          else if (!outcome) break;
        } catch (error) {
          if (!claimedId) throw error;
          const permanent = isPermanent(error);
          await prisma.$transaction(async (tx) => {
            const event = await tx.accountingSourceEvent.findFirst({
              where: { id: claimedId!, organization_id: organization.id, book_id: bookId, status: 'pending' },
              select: { attempt_count: true },
            });
            if (!event) return;
            const attempt = event.attempt_count + 1;
            const exhausted = attempt >= ACCOUNTING_MAX_ATTEMPTS;
            const needsReview = permanent || exhausted;
            await tx.accountingSourceEvent.update({
              where: { organization_id_book_id_id: { organization_id: organization.id, book_id: bookId, id: claimedId! } },
              data: {
                status: needsReview ? 'review' : 'pending',
                attempt_count: attempt,
                last_attempt_at: now,
                next_attempt_at: needsReview ? null : new Date(now.getTime() + retryDelay(attempt)),
                last_error_code: safeErrorCode(error),
              },
            });
          });
          if (permanent) review += 1;
          else deferred += 1;
        }
      }
    });
  }
  return { organizations: organizations.length, posted, review, deferred };
}
