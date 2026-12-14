import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const transaction = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(work);

export const markEventsAfterPredecessorReview = (organization_id: string, book_id: string) => prisma.accountingSourceEvent.updateMany({
  where: { organization_id, book_id, status: 'pending', predecessor: { is: { status: 'review' } } },
  data: { status: 'review', next_attempt_at: null, last_error_code: 'predecessor_needs_review' },
});

export function findActiveAccountingBook(tx: Prisma.TransactionClient, organizationId: string) {
  return tx.accountingBook.findUnique({
    where: { organization_id: organizationId },
    select: { id: true, activated_at: true, minor_digits: true, timezone: true, cutover_day: true, currency: true },
  });
}

export function findLatestSourceRevision(
  tx: Prisma.TransactionClient, organizationId: string, bookId: string, sourceKind: string, sourceId: string, eventKind: string,
) {
  return tx.accountingSourceEvent.findFirst({
    where: { organization_id: organizationId, book_id: bookId, source_kind: sourceKind, source_id: sourceId, event_kind: eventKind },
    orderBy: { source_version: 'desc' },
  });
}

export function findAccountingSourceEvent(tx: Prisma.TransactionClient, organizationId: string, bookId: string, eventId: string) {
  return tx.accountingSourceEvent.findFirst({
    where: { id: eventId, organization_id: organizationId, book_id: bookId },
    include: { journals: { select: { id: true } } },
  });
}

export function markSourceForReview(tx: Prisma.TransactionClient, organizationId: string, bookId: string, eventId: string, errorCode = 'accounting_needs_review') {
  return tx.accountingSourceEvent.update({
    where: { organization_id_book_id_id: { organization_id: organizationId, book_id: bookId, id: eventId } },
    data: { status: 'review', last_error_code: errorCode, next_attempt_at: null },
  });
}

export function findBookCutover(tx: Prisma.TransactionClient, organizationId: string, bookId: string) {
  return tx.accountingBook.findUnique({
    where: { organization_id_id: { organization_id: organizationId, id: bookId } },
    select: { cutover_day: true },
  });
}

export async function captureSourceEvent(tx: Prisma.TransactionClient, event: Prisma.AccountingSourceEventCreateManyInput) {
  await tx.accountingSourceEvent.createMany({ data: [event], skipDuplicates: true });
  const { organization_id, book_id, source_kind, source_id, event_kind, source_version } = event;
  return tx.accountingSourceEvent.findUniqueOrThrow({
    where: {
      organization_id_book_id_source_kind_source_id_event_kind_source_version: {
        organization_id, book_id, source_kind, source_id, event_kind, source_version,
      },
    },
  });
}

export async function lockSourceEvent(tx: Prisma.TransactionClient, organizationId: string, bookId: string, eventId: string) {
  await tx.$queryRaw`SELECT id FROM accounting_source_events
    WHERE organization_id = ${organizationId}::uuid AND book_id = ${bookId}::uuid AND id = ${eventId}::uuid
    FOR UPDATE`;
  return tx.accountingSourceEvent.findFirst({
    where: { id: eventId, organization_id: organizationId, book_id: bookId },
    include: { journals: { select: { id: true } } },
  });
}

/** Claim one due event without making another worker wait on the same tenant's posting. */
export async function claimDueSourceEvent(tx: Prisma.TransactionClient, organizationId: string, bookId: string, now: Date) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT e.id FROM accounting_source_events e
    WHERE e.organization_id = ${organizationId}::uuid AND e.book_id = ${bookId}::uuid
      AND e.status = 'pending' AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= ${now})
      AND (e.predecessor_id IS NULL OR EXISTS (
        SELECT 1 FROM accounting_source_events p WHERE p.id = e.predecessor_id
          AND p.organization_id = e.organization_id AND p.book_id = e.book_id AND p.status IN ('posted', 'superseded')
      ))
      AND (e.source_kind <> 'invoice' OR e.event_kind <> 'movement' OR EXISTS (
        SELECT 1 FROM accounting_source_events issued WHERE issued.organization_id = e.organization_id AND issued.book_id = e.book_id
          AND issued.source_kind = 'invoice' AND issued.source_id = e.source_id AND issued.event_kind = 'issued'
          AND issued.status IN ('posted', 'superseded')
      ))
    ORDER BY e.effective_day, e.captured_at, e.id
    FOR UPDATE SKIP LOCKED LIMIT 1`;
  if (!rows[0]) return null;
  return tx.accountingSourceEvent.findFirst({
    where: { id: rows[0].id, organization_id: organizationId, book_id: bookId },
    include: { journals: { select: { id: true } } },
  });
}

export function findAccountingPeriod(tx: Prisma.TransactionClient, organizationId: string, bookId: string, startDay: Date) {
  return tx.accountingPeriod.findUnique({
    where: { organization_id_book_id_start_day: { organization_id: organizationId, book_id: bookId, start_day: startDay } },
    include: { book: { select: { activated_at: true, cutover_day: true, currency: true, organization: { select: { currency: true } } } } },
  });
}

export function countPostingAccounts(tx: Prisma.TransactionClient, organizationId: string, bookId: string, ids: string[]) {
  return tx.accountingAccount.count({
    where: { id: { in: ids }, organization_id: organizationId, book_id: bookId, allows_posting: true, retired_at: null },
  });
}

export async function createAndSealJournal(
  tx: Prisma.TransactionClient,
  journal: Prisma.AccountingJournalCreateManyInput,
  lines: readonly Omit<Prisma.AccountingJournalLineCreateManyInput, 'organization_id' | 'book_id' | 'journal_id'>[],
) {
  const created = await tx.accountingJournal.create({ data: journal, select: { id: true } });
  await tx.accountingJournalLine.createMany({
    data: lines.map((line) => ({ ...line, organization_id: journal.organization_id, book_id: journal.book_id, journal_id: created.id })),
  });
  await tx.accountingSourceEvent.update({
    where: { organization_id_book_id_id: { organization_id: journal.organization_id, book_id: journal.book_id, id: journal.event_id } },
    data: { status: 'posted', processed_at: new Date(), next_attempt_at: null, last_error_code: null },
  });
  return created.id;
}

export function markSourcePosted(tx: Prisma.TransactionClient, organizationId: string, bookId: string, eventId: string) {
  return tx.accountingSourceEvent.update({
    where: { organization_id_book_id_id: { organization_id: organizationId, book_id: bookId, id: eventId } },
    data: { status: 'posted' },
  });
}
