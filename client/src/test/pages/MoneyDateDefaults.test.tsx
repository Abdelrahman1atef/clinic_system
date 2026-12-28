import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import * as accounting from '../../api/accounting';
import * as branchesApi from '../../api/branches';
import AccountingOperations from '../../components/accounting/AccountingOperations';
import InventoryPurchasing from '../../components/accounting/InventoryPurchasing';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listAccountingChartAccounts: vi.fn(), listAccountingSuppliers: vi.fn(), listAccountingStockItems: vi.fn(), listAccountingStockBalances: vi.fn(),
  listAccountingStockMovements: vi.fn(), listAccountingSupplierBills: vi.fn(), listAccountingCostSchedules: vi.fn(), listAccountingPendingReceipts: vi.fn(),
  listBankStatements: vi.fn(), listBankStatementLines: vi.fn(), listBankMatchCandidates: vi.fn(), listManualAccountingEntries: vi.fn(),
}));
vi.mock('../../api/branches', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/branches')>(), list: vi.fn() }));

/**
 * #1021: the money screens defaulted their date fields to the UTC day (`new Date().toISOString().slice(0, 10)`), so a clinic east
 * of UTC opened a form on yesterday's date for the first hours of its own morning. Cairo is UTC+2, and 22:30 UTC on 31 December is
 * 00:30 on 1 January there - the instant where a UTC slice and the clinic's day disagree, which is the only instant that can tell
 * the two implementations apart.
 *
 * The process is put in Cairo for this file: the day a form defaults to is the browser's day (`utils/date.ts localToday`), and a
 * suite that runs in UTC would pass against the defect.
 *
 * After #990 the two stock forms live on the stock page, so that is where `received_on` and `effective_day` are asserted; the
 * supplier bill, the asset and the payment stayed in accounting.
 */
const originalTz = process.env.TZ;
beforeAll(() => { process.env.TZ = 'Africa/Cairo'; });
afterAll(() => { process.env.TZ = originalTz; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const accountant = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:prepare'] };
const stockWriter = { ...adminUser, permissions: [...adminUser.permissions, 'core.inventory:read', 'inventory:prepare'] };
const atCairoMidnight = () => {
  // Only Date is faked: rendering and user events keep their own timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T22:30:00Z'));
  // The defect, stated: in UTC this instant is still 31 December, and that is what the forms used to write.
  expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-31');
};
const emptyStock = () => {
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockItems).mockResolvedValue([{ id: 'item-1', sku: 'GLOVE', name: 'Gloves', unit: 'box' }]);
  vi.mocked(branchesApi.list).mockResolvedValue([]);
};

it('defaults a receipt and a movement to the clinic day, not the UTC day', async () => {
  emptyStock();
  atCairoMidnight();
  await switchLanguage('en');
  renderPage(<InventoryPurchasing />, { user: stockWriter });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  expect(document.querySelector<HTMLInputElement>('input[name="received_on"]')!.value).toBe('2027-01-01');
  expect(document.querySelector<HTMLInputElement>('input[name="movement_date"]')!.value).toBe('2027-01-01');
});

it('defaults the dates that stayed in accounting the same way', async () => {
  emptyStock();
  vi.mocked(accounting.listAccountingChartAccounts).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingCostSchedules).mockResolvedValue({ contracts: [], assets: [] });
  vi.mocked(accounting.listAccountingPendingReceipts).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(accounting.listBankStatements).mockResolvedValue([]);
  vi.mocked(accounting.listBankStatementLines).mockResolvedValue([]);
  vi.mocked(accounting.listBankMatchCandidates).mockResolvedValue([]);
  vi.mocked(accounting.listManualAccountingEntries).mockResolvedValue([]);
  atCairoMidnight();
  await switchLanguage('en');
  renderPage(<AccountingOperations />, { user: accountant });
  await screen.findByRole('heading', { name: 'Accounting operations' });

  expect(document.querySelector<HTMLInputElement>('input[name="asset_acquired"]')!.value).toBe('2027-01-01');
});
