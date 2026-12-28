import { afterEach, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import * as accounting from '../../api/accounting';
import * as branchesApi from '../../api/branches';
import AccountingOperations from '../../components/accounting/AccountingOperations';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listAccountingChartAccounts: vi.fn(), listAccountingSuppliers: vi.fn(), listAccountingStockItems: vi.fn(), listAccountingStockBalances: vi.fn(),
  listAccountingStockMovements: vi.fn(), listAccountingSupplierBills: vi.fn(), listAccountingCostSchedules: vi.fn(), createAccountingSupplier: vi.fn(),
  receiveAccountingStock: vi.fn(), createAccountingSupplierBill: vi.fn(), payAccountingSupplierBill: vi.fn(), listAccountingPendingReceipts: vi.fn(),
  createAccountingContract: vi.fn(), createAccountingAsset: vi.fn(),
  listBankStatements: vi.fn(), listBankStatementLines: vi.fn(), listBankMatchCandidates: vi.fn(), matchBankStatementLine: vi.fn(), importBankStatement: vi.fn(),
  listManualAccountingEntries: vi.fn(), prepareManualAccountingEntry: vi.fn(), approveManualAccountingEntry: vi.fn(),
}));
vi.mock('../../api/branches', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/branches')>(), list: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

const accountUser = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:prepare'] };
const account = { id: 'account-1', code: 'EXP', name_en: 'Operating expense', name_ar: 'مصروف تشغيلي', type: 'expense' as const,
  source_mapping: 'operating_expense' as const, allows_posting: true, is_control: false };

/** #1002: the pending list is read from the server, and since #1002 a receipt can arrive without a supplier. The screen read
 *  `row.supplier.code` on every row, so the first sample or gift a clinic recorded took the accounting page down. The ordinary
 *  purchase sits in the same list here on purpose: a fix that blanks every row would pass a case with only the new shape in it. */
const setUp = () => {
  vi.mocked(accounting.listAccountingChartAccounts).mockResolvedValue([account]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockItems).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingCostSchedules).mockResolvedValue({ contracts: [], assets: [] });
  vi.mocked(accounting.listBankStatements).mockResolvedValue([]);
  vi.mocked(accounting.listBankStatementLines).mockResolvedValue([]);
  vi.mocked(accounting.listBankMatchCandidates).mockResolvedValue([]);
  vi.mocked(accounting.listManualAccountingEntries).mockResolvedValue([]);
  vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'branch-1', organization_id: 'org-1', name: 'Main', name_ar: 'الرئيسي', code: 'MAIN', address: null,
    city: null, country: 'SA', phone: null, email: null, is_main: true, status: 'active' }]);
};

it('renders a receipt that arrived without a supplier beside one that has a supplier', async () => {
  setUp();
  vi.mocked(accounting.listAccountingPendingReceipts).mockResolvedValue({ total: 2, items: [
    { id: 'receipt-purchase', supplier_id: 'supplier-1', branch_id: 'branch-1', receipt_number: 'SUP-INV-77', received_on: '2026-01-05',
      source: 'purchase', received_milli: '2000', billed_milli: '0', pending_milli: '2000',
      supplier: { id: 'supplier-1', code: 'SUP-01', name: 'Dental supplier' }, branch: { id: 'branch-1', name: 'Main' }, lines: [] },
    { id: 'receipt-sample', supplier_id: null, branch_id: 'branch-1', receipt_number: 'SAMPLE-000001', received_on: '2026-01-06',
      source: 'gift_or_sample', received_milli: '1000', billed_milli: '0', pending_milli: '1000',
      supplier: null, branch: { id: 'branch-1', name: 'Main' }, lines: [] },
  ] });
  await switchLanguage('en');
  renderPage(<AccountingOperations />, { user: accountUser });

  expect(await screen.findByText(/^SUP-INV-77 · SUP-01 · 2026-01-05/)).toBeInTheDocument();
  expect(await screen.findByText(/^SAMPLE-000001 · Gift or sample · 2026-01-06/)).toBeInTheDocument();
  expect(screen.queryByText(/SAMPLE-000001 · null/)).toBeNull();
  expect(screen.queryByText(/undefined/)).toBeNull();
  // The API refuses a supplier bill against a supplier-less receipt with a 409, so that row offers no way in.
  expect(screen.getAllByRole('button', { name: 'Record the bill' })).toHaveLength(1);
});
