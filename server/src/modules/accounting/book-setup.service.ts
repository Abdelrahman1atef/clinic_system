import type { AccountingReminder, Prisma } from '@prisma/client';
import { changeCurrency } from '../../shared/currency-lock';
import { minorDigits } from '../../shared/currency-units';
import { AppError, conflict, notFound } from '../../shared/errors';
import { describe, recordWithin } from '../audit/audit.service';
import { createBookSetup, findBookOrganization, findBookSetup, readBookBalances, updateBookReminders } from './opening.repository';
import { SOURCE_MAPPING_TYPES } from './accounting-mappings';

export const ACCOUNTING_REMINDERS = ['deposit_tax', 'prior_corrections', 'payer_terms', 'doctor_contracts'] as const satisfies readonly AccountingReminder[];

export type SetupAccount = Pick<Prisma.AccountingAccountCreateManyBookInput,
  'code' | 'name_en' | 'name_ar' | 'type' | 'statement_key' | 'source_mapping'> & { is_control: boolean };

export interface BookSetup {
  cutover_day: string;
  fiscal_start_month: number;
  stock_method: 'fifo' | 'moving_average';
  accounts: SetupAccount[];
}

function accountSetupKey(accounts: SetupAccount[]) {
  return JSON.stringify(accounts.map((account) => [
    account.code, account.name_en, account.name_ar, account.type, account.statement_key, account.source_mapping, account.is_control,
  ]).sort(([a], [b]) => String(a).localeCompare(String(b))));
}

function validateSourceMappings(accounts: readonly SetupAccount[]) {
  const mapped = accounts.filter(({ source_mapping }) => source_mapping !== null && source_mapping !== undefined);
  const keys = mapped.map(({ source_mapping }) => source_mapping);
  if (new Set(keys).size !== keys.length || mapped.some(({ source_mapping, type }) =>
    source_mapping !== null && source_mapping !== undefined && SOURCE_MAPPING_TYPES[source_mapping] !== type,
  )) throw new AppError(422, 'errors.validation_error');
}

export async function readBookSetup(tx: Prisma.TransactionClient, organizationId: string) {
  const book = await findBookSetup(tx, organizationId);
  if (!book) return null;
  const balances = await readBookBalances(tx, organizationId, book.id);
  const byAccount = new Map(balances.map(({ account_id, _sum }) =>
    [account_id, ((_sum.debit_minor ?? 0n) - (_sum.credit_minor ?? 0n)).toString()],
  ));
  return { ...book, accounts: book.accounts.map((account) => ({ ...account, balance_minor: byAccount.get(account.id) ?? '0' })) };
}

export async function saveBookReminders(
  tx: Prisma.TransactionClient, organizationId: string, actorId: string, reminders: AccountingReminder[],
) {
  await changeCurrency(tx, organizationId);
  const book = await findBookSetup(tx, organizationId);
  if (!book) throw notFound();
  const pending = ACCOUNTING_REMINDERS.filter((reminder) => reminders.includes(reminder));
  if (JSON.stringify(book.pending_reminders) === JSON.stringify(pending)) return { pending_reminders: pending };
  const updated = await updateBookReminders(tx, organizationId, pending);
  await recordWithin(tx, {
    organization_id: organizationId, user_id: actorId, action: 'update', entity_type: 'accounting_book', entity_id: book.id,
    description: describe('update', 'accounting_book', book.id),
    changes: { pending_reminders: { before: book.pending_reminders, after: pending } },
  });
  return updated;
}

export async function prepareBookSetup(
  tx: Prisma.TransactionClient, organizationId: string, actorId: string, input: BookSetup,
) {
  const cutover = new Date(`${input.cutover_day}T00:00:00Z`);
  if (!Number.isFinite(cutover.getTime()) || cutover.toISOString().slice(0, 10) !== input.cutover_day ||
      new Set(input.accounts.map(({ code }) => code)).size !== input.accounts.length) {
    throw new AppError(422, 'errors.validation_error');
  }
  validateSourceMappings(input.accounts);
  await changeCurrency(tx, organizationId);
  const existing = await findBookSetup(tx, organizationId);
  if (existing) {
    // A book row with no chart is not an initialised book. It exists because stock needed somewhere to hang before the clinic bought
    // bookkeeping (079 WP-15 T098-02, OD-20): `costs.service.ts` creates it un-activated and with no accounts. Completing it is this
    // call's job - refusing here, which is what the key comparison below does to an empty chart, would leave a clinic with a book row
    // it cannot finish and a stock module it cannot use, and the install path would later activate a book with no accounts because it
    // saw a row and concluded the setup had been done.
    if (existing.accounts.length === 0) {
      await tx.accountingBook.update({ where: { organization_id: organizationId }, data: {
        cutover_day: cutover, fiscal_start_month: input.fiscal_start_month, stock_method: input.stock_method,
      } });
      await tx.accountingAccount.createMany({ data: input.accounts.map((account) => ({
        ...account, organization_id: organizationId, book_id: existing.id,
      })) });
      const completed = await findBookSetup(tx, organizationId);
      if (!completed) throw notFound();
      await recordWithin(tx, {
        organization_id: organizationId, user_id: actorId, action: 'update', entity_type: 'accounting_book', entity_id: existing.id,
        description: describe('update', 'accounting_book', existing.id),
        changes: { accounts: { before: 0, after: completed.accounts.length } },
      });
      return completed;
    }
    if (existing.cutover_day.getTime() !== cutover.getTime() || existing.stock_method !== input.stock_method ||
        existing.fiscal_start_month !== input.fiscal_start_month ||
        accountSetupKey(existing.accounts) !== accountSetupKey(input.accounts)) throw conflict();
    return existing;
  }
  const organization = await findBookOrganization(tx, organizationId);
  if (!organization) throw notFound();
  const book = await createBookSetup(tx, {
    organization_id: organizationId,
    currency: organization.currency,
    minor_digits: minorDigits(organization.currency),
    timezone: organization.timezone,
    cutover_day: cutover,
    fiscal_start_month: input.fiscal_start_month,
    stock_method: input.stock_method,
  }, input.accounts);
  await recordWithin(tx, {
    organization_id: organizationId, user_id: actorId, action: 'create', entity_type: 'accounting_book', entity_id: book.id,
    description: describe('create', 'accounting_book', book.id),
  });
  return book;
}
