import type { AccountingAccountSourceKey, AccountingAccountType, Prisma } from '@prisma/client';

/** Required ledger class for each business source mapping. The database repeats this check as a constraint. */
export const SOURCE_MAPPING_TYPES: Readonly<Record<AccountingAccountSourceKey, AccountingAccountType>> = {
  bank: 'asset',
  cash_drawer: 'asset',
  processor_clearing: 'asset',
  patient_receivable: 'asset',
  insurer_receivable: 'asset',
  unapplied_insurer: 'liability',
  inventory: 'asset',
  recoverable_tax: 'asset',
  prepaid_expense: 'asset',
  accumulated_depreciation: 'asset',
  patient_advance: 'liability',
  deferred_service: 'liability',
  tax_payable: 'liability',
  credit_payable: 'liability',
  supplier_payable: 'liability',
  goods_received: 'liability',
  payroll_payable: 'liability',
  owner_equity: 'equity',
  opening_equity: 'equity',
  service_revenue: 'revenue',
  unbilled_service: 'asset',
  operating_expense: 'expense',
  payroll_expense: 'expense',
  depreciation_expense: 'expense',
  stock_loss: 'expense',
  processing_fee_expense: 'expense',
};

export function findMappedAccount(
  tx: Prisma.TransactionClient,
  organizationId: string,
  bookId: string,
  source: AccountingAccountSourceKey,
) {
  return tx.accountingAccount.findUnique({
    where: { organization_id_book_id_source_mapping: { organization_id: organizationId, book_id: bookId, source_mapping: source } },
  });
}
