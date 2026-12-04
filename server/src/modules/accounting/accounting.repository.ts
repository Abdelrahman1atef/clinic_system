import type { Prisma } from '@prisma/client';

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
    data: { status: 'posted' },
  });
  return created.id;
}
