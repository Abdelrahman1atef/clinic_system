import type { Prisma } from '@prisma/client';
import { holdCurrency } from '../../shared/currency-lock';
import { AppError, conflict, notFound } from '../../shared/errors';
import { describe, recordWithin } from '../audit/audit.service';
import { captureSourceEvent, countPostingAccounts, createAndSealJournal, findAccountingPeriod, lockSourceEvent } from './accounting.repository';
import { isBalancedJournal } from './journal-math';
import { holdAccountingPeriods } from './period-lock';

type SourceEvidence = Omit<Prisma.AccountingSourceEventCreateManyInput, 'id' | 'status' | 'captured_at'>;

/** Called within the transaction that records the source evidence. */
export async function captureAccountingSource(tx: Prisma.TransactionClient, evidence: SourceEvidence) {
  const { organization_id, book_id, effective_day, payload_hash } = evidence;
  const month = `${new Date(effective_day).toISOString().slice(0, 7)}-01`;
  await holdCurrency(tx, organization_id);
  await holdAccountingPeriods(tx, book_id, [month], 'shared');
  const period = await findAccountingPeriod(tx, organization_id, book_id, new Date(month));
  const event = await captureSourceEvent(tx, {
    ...evidence,
    status: period?.status === 'published' ? 'review' : 'pending',
  });
  if (event.payload_hash !== payload_hash ||
      event.predecessor_id !== (evidence.predecessor_id ?? null) ||
      event.effective_day.toISOString().slice(0, 10) !== new Date(effective_day).toISOString().slice(0, 10)) {
    throw conflict();
  }
  return event;
}

interface PostingLine {
  accountId: string;
  branchId: string;
  debitMinor: bigint;
  creditMinor: bigint;
}

interface PostSource {
  organizationId: string;
  bookId: string;
  eventId: string;
  payloadHash: string;
  postingMonth: string;
  actorId: string;
  approvalId?: string;
  lines: readonly PostingLine[];
}

/** Post inside a tenant transaction. The caller supplies lines derived from approved source evidence. */
export async function postAccountingSource(tx: Prisma.TransactionClient, input: PostSource) {
  const { organizationId, bookId, eventId, postingMonth, lines } = input;
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(postingMonth) || postingMonth.startsWith('0000')) {
    throw new AppError(422, 'errors.validation_error');
  }

  await holdCurrency(tx, organizationId);
  await holdAccountingPeriods(tx, bookId, [postingMonth], 'shared');
  const event = await lockSourceEvent(tx, organizationId, bookId, eventId);
  if (!event) throw notFound();
  if (event.payload_hash !== input.payloadHash) throw conflict();
  if (event.journals.length) return { journalId: event.journals[0].id, replayed: true };
  if (event.status !== 'pending') throw conflict();
  if (!isBalancedJournal(lines)) throw new AppError(422, 'errors.validation_error');

  const period = await findAccountingPeriod(tx, organizationId, bookId, new Date(`${postingMonth}T00:00:00Z`));
  if (!period || period.status === 'published') throw conflict();
  const { book } = period;
  if (!book.activated_at || book.currency !== book.organization.currency || event.effective_day < book.cutover_day) {
    throw conflict();
  }
  const accountIds = [...new Set(lines.map(({ accountId }) => accountId))];
  if (await countPostingAccounts(tx, organizationId, bookId, accountIds) !== accountIds.length) {
    throw new AppError(422, 'errors.validation_error');
  }
  const journalId = await createAndSealJournal(tx, {
    organization_id: organizationId,
    book_id: bookId,
    period_id: period.id,
    event_id: event.id,
    effective_day: event.effective_day,
    actor_id: input.actorId,
    approval_id: input.approvalId,
  }, lines.map((line) => ({
    account_id: line.accountId,
    branch_id: line.branchId,
    debit_minor: line.debitMinor,
    credit_minor: line.creditMinor,
  })));
  await recordWithin(tx, {
    organization_id: organizationId,
    user_id: input.actorId,
    action: 'create',
    entity_type: 'accounting_journal',
    entity_id: journalId,
    description: describe('create', 'accounting_journal', journalId),
    changes: { event_id: { before: null, after: event.id }, period_id: { before: null, after: period.id } },
  });
  return { journalId, replayed: false };
}
