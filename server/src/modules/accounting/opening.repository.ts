import type { AccountingReminder, Prisma } from '@prisma/client';

export function findBookSetup(tx: Prisma.TransactionClient, organizationId: string) {
  return tx.accountingBook.findUnique({
    where: { organization_id: organizationId },
    include: { accounts: { orderBy: { code: 'asc' } } },
  });
}

export function findBookOrganization(tx: Prisma.TransactionClient, organizationId: string) {
  return tx.organization.findUnique({
    where: { id: organizationId }, select: { currency: true, timezone: true },
  });
}

export function readBookBalances(tx: Prisma.TransactionClient, organizationId: string, bookId: string) {
  return tx.accountingJournalLine.groupBy({
    by: ['account_id'],
    where: { organization_id: organizationId, book_id: bookId },
    _sum: { debit_minor: true, credit_minor: true },
  });
}

export function createBookSetup(
  tx: Prisma.TransactionClient,
  book: Prisma.AccountingBookUncheckedCreateInput,
  accounts: Prisma.AccountingAccountCreateManyBookInput[],
) {
  return tx.accountingBook.create({
    data: { ...book, accounts: { createMany: { data: accounts } } },
    include: { accounts: { orderBy: { code: 'asc' } } },
  });
}

export function updateBookReminders(tx: Prisma.TransactionClient, organizationId: string, reminders: AccountingReminder[]) {
  return tx.accountingBook.update({
    where: { organization_id: organizationId },
    data: { pending_reminders: reminders },
    select: { pending_reminders: true },
  });
}

export function findOpeningBook(tx: Prisma.TransactionClient, organizationId: string, bookId: string) {
  return tx.accountingBook.findUnique({
    where: { organization_id_id: { organization_id: organizationId, id: bookId } },
    include: { organization: { select: { currency: true, timezone: true } } },
  });
}

export function openingAccounts(tx: Prisma.TransactionClient, organizationId: string, bookId: string, ids: string[]) {
  return tx.accountingAccount.findMany({
    where: { organization_id: organizationId, book_id: bookId, id: { in: ids }, allows_posting: true, retired_at: null },
    select: { id: true, is_control: true, type: true },
  });
}

export async function activateBook(tx: Prisma.TransactionClient, organizationId: string, bookId: string, month: Date) {
  await tx.accountingPeriod.create({
    data: { organization_id: organizationId, book_id: bookId, start_day: month },
  });
  await tx.accountingBook.update({
    where: { organization_id_id: { organization_id: organizationId, id: bookId } },
    data: { activated_at: new Date() },
  });
}
