import type { Prisma } from '@prisma/client';
import { AppError } from '../../shared/errors';
import { postAccountingSource, type PostingLine } from './accounting.service';

type SchedulePayload = { branch_id: string; lines: Array<{ account_id: string; debit_minor: string; credit_minor: string }> };

/** Posts immutable cost schedule and payroll accrual evidence using account IDs frozen in the source event. */
export async function postCostScheduleEvent(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await tx.accountingSourceEvent.findFirst({ where: { id: input.eventId, organization_id: input.organizationId,
    book_id: input.bookId, source_kind: { in: ['cost_contract', 'fixed_asset', 'payroll', 'manual_entry', 'cash_disbursement'] } } });
  if (!event) throw new AppError(404, 'accounting.source_missing');
  const payload = event.payload as unknown as SchedulePayload;
  // A disposal may require cash, accumulated depreciation, asset cost and a gain or loss line.
  if (!payload.branch_id || !Array.isArray(payload.lines) || payload.lines.length < 2 || payload.lines.length > 5) {
    throw new AppError(422, 'accounting.invalid_source');
  }
  const lines: PostingLine[] = payload.lines.map((line) => {
    if (!line.account_id || !/^(0|[1-9]\d*)$/.test(line.debit_minor) || !/^(0|[1-9]\d*)$/.test(line.credit_minor)) {
      throw new AppError(422, 'accounting.invalid_source');
    }
    return { accountId: line.account_id, branchId: payload.branch_id,
      debitMinor: BigInt(line.debit_minor), creditMinor: BigInt(line.credit_minor) };
  }).filter((line) => line.debitMinor !== 0n || line.creditMinor !== 0n);
  if (lines.length < 2 || lines.some((line) => line.debitMinor < 0n || line.creditMinor < 0n
    || (line.debitMinor > 0n && line.creditMinor > 0n))) throw new AppError(422, 'accounting.invalid_source');
  const accounts = await tx.accountingAccount.count({ where: { organization_id: input.organizationId, book_id: input.bookId,
    id: { in: [...new Set(lines.map((line) => line.accountId))] } } });
  if (accounts !== new Set(lines.map((line) => line.accountId)).size) throw new AppError(422, 'accounting.mapping_missing');
  const manual = event.source_kind === 'manual_entry' ? await tx.accountingManualEntry.findFirst({ where: { organization_id: input.organizationId,
    book_id: input.bookId, id: event.source_id, status: 'approved' }, select: { approved_by: true } }) : null;
  if (event.source_kind === 'manual_entry' && !manual?.approved_by) throw new AppError(422, 'accounting.manual_entry_not_approved');
  const disbursement = event.source_kind === 'cash_disbursement' ? await tx.cashDisbursement.findFirst({ where: { organization_id: input.organizationId,
    book_id: input.bookId, id: event.source_id, status: 'approved', accounting_event_id: event.id }, select: { approved_by: true } }) : null;
  if (event.source_kind === 'cash_disbursement' && !disbursement?.approved_by) throw new AppError(422, 'accounting.cash_disbursement_not_approved');
  return postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId,
    approvalId: manual?.approved_by ?? disbursement?.approved_by ?? undefined, lines });
}
