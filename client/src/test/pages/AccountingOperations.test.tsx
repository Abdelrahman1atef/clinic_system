import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import * as branchesApi from '../../api/branches';
import AccountingOperations from '../../components/accounting/AccountingOperations';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listAccountingChartAccounts: vi.fn(), listAccountingSuppliers: vi.fn(), listAccountingStockItems: vi.fn(), listAccountingStockBalances: vi.fn(),
  listAccountingStockMovements: vi.fn(), listAccountingSupplierBills: vi.fn(), listAccountingCostSchedules: vi.fn(), createAccountingSupplier: vi.fn(),
  receiveAccountingStock: vi.fn(), createAccountingSupplierBill: vi.fn(), payAccountingSupplierBill: vi.fn(),
  createAccountingContract: vi.fn(), createAccountingAsset: vi.fn(),
  listBankStatements: vi.fn(), listBankStatementLines: vi.fn(), listBankMatchCandidates: vi.fn(), matchBankStatementLine: vi.fn(), importBankStatement: vi.fn(),
  listManualAccountingEntries: vi.fn(), prepareManualAccountingEntry: vi.fn(), approveManualAccountingEntry: vi.fn(),
}));
vi.mock('../../api/branches', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/branches')>(), list: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

const accountUser = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:prepare'] };
const account = { id: 'account-1', code: 'EXP', name_en: 'Operating expense', name_ar: 'مصروف تشغيلي', type: 'expense' as const,
  source_mapping: 'operating_expense' as const, allows_posting: true, is_control: false };
const setUp = () => {
  vi.mocked(accounting.listAccountingChartAccounts).mockResolvedValue([account]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockItems).mockResolvedValue([{ id: 'item-1', sku: 'GLOVE', name: 'Gloves', unit: 'box' }]);
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingCostSchedules).mockResolvedValue({ contracts: [], assets: [] });
  vi.mocked(accounting.listBankStatements).mockResolvedValue([]);
  vi.mocked(accounting.listBankStatementLines).mockResolvedValue([]);
  vi.mocked(accounting.listBankMatchCandidates).mockResolvedValue([]);
  vi.mocked(accounting.listManualAccountingEntries).mockResolvedValue([]);
  vi.mocked(accounting.receiveAccountingStock).mockClear();
  vi.mocked(accounting.payAccountingSupplierBill).mockClear();
  vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'branch-1', organization_id: 'org-1', name: 'Main', name_ar: 'الرئيسي', code: 'MAIN', address: null,
    city: null, country: 'SA', phone: null, email: null, is_main: true, status: 'active' }]);
};

it('shows a translated statement import workspace and submits an account scoped import', async () => {
  setUp();
  const bank = { id: 'bank-1', code: 'BANK', name_en: 'Bank', name_ar: 'بنك', type: 'asset' as const,
    source_mapping: 'bank' as const, allows_posting: true, is_control: true };
  vi.mocked(accounting.listAccountingChartAccounts).mockResolvedValue([account, bank]);
  vi.mocked(accounting.importBankStatement).mockResolvedValue({ id: 'statement-1', replayed: false, lines: [] });
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  expect(await screen.findByRole('heading', { name: 'Bank and processor reconciliation' })).toBeInTheDocument();
  await actor.selectOptions(screen.getByRole('combobox', { name: 'Bank or processor account' }), 'bank-1');
  await actor.type(screen.getByRole('textbox', { name: 'Statement reference' }), 'jan-2026');
  await actor.clear(screen.getByRole('textbox', { name: 'Statement CSV' }));
  await actor.type(screen.getByRole('textbox', { name: 'Statement CSV' }), 'date,amount,transaction_id,reference{enter}2026-01-05,-7.00,bank-tx,Equipment');
  await actor.click(screen.getByRole('button', { name: 'Import statement' }));
  await waitFor(() => expect(accounting.importBankStatement).toHaveBeenCalledWith({ account_id: 'bank-1', statement_ref: 'jan-2026',
    csv: 'date,amount,transaction_id,reference\n2026-01-05,-7.00,bank-tx,Equipment' }));
});

it('loads the operational workspaces and submits supplier creation to the accounting API', async () => {
  setUp(); vi.mocked(accounting.createAccountingSupplier).mockResolvedValue({} as never);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  expect(await screen.findByRole('heading', { name: 'Accounting operations' })).toBeInTheDocument();
  expect(screen.getByText('Fixed assets and depreciation')).toBeInTheDocument();
  await actor.type(document.querySelector<HTMLInputElement>('input[name="supplier_code"]')!, 'SUP-01');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="supplier_name"]')!, 'Dental supplier');
  await actor.click(screen.getByRole('button', { name: 'Add supplier' }));
  await waitFor(() => expect(accounting.createAccountingSupplier).toHaveBeenCalledWith({ code: 'SUP-01', name: 'Dental supplier', tax_reference: '' }));
});

it('renders operations in Arabic RTL and hides preparation forms from read-only finance users', async () => {
  setUp(); await switchLanguage('ar');
  renderPage(<AccountingOperations />, { user: { ...accountUser, permissions: accountUser.permissions.filter((item) => item !== 'accounting:prepare') } });
  expect(await screen.findByRole('heading', { name: 'العمليات المحاسبية' })).toBeInTheDocument();
  expect(screen.getByText('الأصول الثابتة والإهلاك')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'إضافة مورد' })).not.toBeInTheDocument();
  expect(document.documentElement.dir).toBe('rtl');
});

it('records stock receipt and supplier invoice against the returned receipt line', async () => {
  setUp();
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([{ id: 'supplier-1', code: 'SUP', name: 'Supplier', tax_reference: null }]);
  vi.mocked(accounting.receiveAccountingStock).mockResolvedValue({ id: 'receipt-1', lines: [{ id: 'receipt-line-1', item_id: 'item-1', quantity_milli: '3000', unit_cost_minor: '200' }] });
  vi.mocked(accounting.createAccountingSupplierBill).mockResolvedValue({} as never);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  await screen.findByRole('heading', { name: 'Accounting operations' });
  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-42');
  // 079/#927: the operator types 3 boxes at 2.00 - what the shelf count says - and the API receives thousandths and
  // minor units. Before this, the form asked for 3000 and 200 and a person typing 3 stored 0.003 of a box.
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '3');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '2.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  // What the form sent, not what the mocked response says: 3 boxes at 2.00 in, thousandths and minor units out.
  await waitFor(() => expect(accounting.receiveAccountingStock).toHaveBeenCalledWith(expect.objectContaining({
    supplier_id: 'supplier-1', branch_id: 'branch-1', receipt_number: 'GRN-42',
    lines: [{ item_id: 'item-1', quantity_milli: '3000', unit_cost_minor: '200' }],
  }), expect.any(String)));
  await screen.findByRole('heading', { name: 'Supplier invoice for receipt GRN-42' });
  await actor.type(document.querySelector<HTMLInputElement>('input[name="supplier_invoice_number"]')!, 'SUP-INV-42');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="supplier_net_minor"]')!, '6.00');
  const taxInput = document.querySelector<HTMLInputElement>('input[name="supplier_tax_minor"]')!;
  await actor.clear(taxInput); await actor.type(taxInput, '0.60');
  await actor.click(screen.getByRole('button', { name: 'Record supplier bill' }));
  await waitFor(() => expect(accounting.createAccountingSupplierBill).toHaveBeenCalledWith(expect.objectContaining({
    receipt_id: 'receipt-1', supplier_number: 'SUP-INV-42', net_minor: '600', tax_minor: '60',
    lines: [{ receipt_line_id: 'receipt-line-1', quantity_milli: '3000', net_minor: '600', tax_minor: '60' }],
  }), expect.any(String)));
});

it('submits contract schedules and fixed asset acquisition through accounting APIs', async () => {
  setUp();
  vi.mocked(accounting.listAccountingChartAccounts).mockResolvedValue([
    account,
    { id: 'prepaid-1', code: 'PREPAID', name_en: 'Prepaid costs', name_ar: 'مصروف مقدم', type: 'asset', source_mapping: 'prepaid_expense', allows_posting: true, is_control: false },
    { id: 'asset-1', code: 'EQUIP', name_en: 'Equipment', name_ar: 'معدات', type: 'asset', source_mapping: null, allows_posting: true, is_control: false },
    { id: 'bank-1', code: 'BANK', name_en: 'Bank', name_ar: 'بنك', type: 'asset', source_mapping: 'bank', allows_posting: true, is_control: true },
  ]);
  vi.mocked(accounting.createAccountingContract).mockResolvedValue({} as never);
  vi.mocked(accounting.createAccountingAsset).mockResolvedValue({} as never);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  await screen.findByRole('heading', { name: 'Accounting operations' });
  await actor.type(document.querySelector<HTMLInputElement>('input[name="contract_name"]')!, 'Clinic rent');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="contract_total"]')!, '120000');
  await actor.click(screen.getByRole('button', { name: 'Create schedule' }));
  await waitFor(() => expect(accounting.createAccountingContract).toHaveBeenCalledWith(expect.objectContaining({
    branch_id: 'branch-1', name: 'Clinic rent', mode: 'prepaid', total_minor: '120000', expense_account_id: 'account-1',
    prepayment_account_id: 'prepaid-1', funding_account_id: 'bank-1',
  }), expect.any(String)));
  await actor.type(document.querySelector<HTMLInputElement>('input[name="asset_number"]')!, 'ASSET-01');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="asset_name"]')!, 'Dental chair');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="asset_cost"]')!, '900000');
  await actor.click(screen.getByRole('button', { name: 'Record asset acquisition' }));
  await waitFor(() => expect(accounting.createAccountingAsset).toHaveBeenCalledWith(expect.objectContaining({
    branch_id: 'branch-1', asset_number: 'ASSET-01', name: 'Dental chair', asset_account_id: 'asset-1', funding_account_id: 'bank-1',
    cost_minor: '900000', useful_months: 36,
  }), expect.any(String)));
});

it('takes the digits an Arabic keyboard produces, and prints the balance the way the inventory page prints it', async () => {
  setUp();
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([{ id: 'supplier-1', code: 'SUP', name: 'Supplier', tax_reference: null }]);
  // The same balance the read-only inventory page shows as 10 and 855.00. This table used to print the stored 10000.
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([{ id: 'balance-1', branch_id: 'branch-1', quantity_milli: '10000', value_minor: '85500',
    item: { id: 'item-1', sku: 'GLOVE', name: 'Gloves', unit: 'box' }, branch: { id: 'branch-1', name: 'Main', name_ar: 'الرئيسي' } }]);
  vi.mocked(accounting.receiveAccountingStock).mockClear();
  vi.mocked(accounting.receiveAccountingStock).mockResolvedValue({ id: 'receipt-1', lines: [{ id: 'receipt-line-1', item_id: 'item-1', quantity_milli: '10000', unit_cost_minor: '8550' }] });
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  await screen.findByRole('heading', { name: 'Accounting operations' });

  const row = (await screen.findByRole('cell', { name: 'GLOVE · Gloves' })).closest('tr');
  expect(row).not.toBeNull();
  expect(within(row as HTMLElement).getByText('10')).toBeInTheDocument();
  expect(within(row as HTMLElement).getByText('855.00')).toBeInTheDocument();
  expect(within(row as HTMLElement).queryByText('10000')).toBeNull();

  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-43');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '١٠');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '٨٥٫٥٠');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  await waitFor(() => expect(accounting.receiveAccountingStock).toHaveBeenCalledWith(expect.objectContaining({
    lines: [{ item_id: 'item-1', quantity_milli: '10000', unit_cost_minor: '8550' }],
  }), expect.any(String)));
});

it('refuses more decimals than the quantity holds instead of rounding them away', async () => {
  setUp();
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([{ id: 'supplier-1', code: 'SUP', name: 'Supplier', tax_reference: null }]);
  vi.mocked(accounting.receiveAccountingStock).mockClear();
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  await screen.findByRole('heading', { name: 'Accounting operations' });
  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-44');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '1.2345');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '2.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  // The message says what the field holds, not that something was "too precise": the operator has to know what to type.
  expect(await screen.findByText('The quantity takes numbers only, with at most 3 decimals.')).toBeInTheDocument();
  expect(accounting.receiveAccountingStock).not.toHaveBeenCalled();
});

it('keeps the pay button off for an amount the server would refuse', async () => {
  setUp();
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([{ id: 'bill-1', supplier_number: 'SUP-INV-1', total_minor: '5000', paid_minor: '0',
    credited_minor: '0', outstanding_minor: '5000', due_day: '2026-12-31', supplier: { id: 'supplier-1', code: 'SUP', name: 'Supplier' }, payments: [] }]);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: { ...accountUser, permissions: [...accountUser.permissions, 'accounting:disburse'] } });
  await screen.findByRole('heading', { name: 'Accounting operations' });
  expect(await screen.findByRole('button', { name: 'Pay supplier' })).toBeDisabled();

  const amount = document.querySelector<HTMLInputElement>('input[name="supplier-payment-bill-1"]')!;
  await actor.type(amount, '0');
  // Zero parses as a number and is not a payment: the server refuses it, so the button stays off rather than sending it.
  expect(screen.getByRole('button', { name: 'Pay supplier' })).toBeDisabled();

  await actor.clear(amount);
  await actor.type(amount, '10.00');
  expect(screen.getByRole('button', { name: 'Pay supplier' })).toBeEnabled();
});

it('refuses a receipt of zero, which parses and is not a quantity', async () => {
  setUp();
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([{ id: 'supplier-1', code: 'SUP', name: 'Supplier', tax_reference: null }]);
  vi.mocked(accounting.receiveAccountingStock).mockClear();
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingOperations />, { user: accountUser });
  await screen.findByRole('heading', { name: 'Accounting operations' });
  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-45');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '0');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '2.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  // The server refuses `quantity <= 0n`; the form says why in the operator's terms instead of sending it.
  expect(await screen.findByText('The quantity has to be more than zero.')).toBeInTheDocument();
  expect(accounting.receiveAccountingStock).not.toHaveBeenCalled();
});
