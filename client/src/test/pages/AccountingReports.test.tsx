import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import AccountingReports from '../../components/accounting/AccountingReports';
import { adminUser } from '../mocks/api';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (original) => ({ ...await original<typeof import('../../api/accounting')>(),
  getPeriodChecklist: vi.fn(), closeAccountingPeriod: vi.fn(), reopenAccountingPeriod: vi.fn(), getFinancialStatement: vi.fn(), downloadFinancialStatement: vi.fn() }));
vi.mock('../../utils/download', () => ({ saveBlob: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

const user = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:close', 'accounting:reopen', 'accounting:export'] };
const checklist: accounting.PeriodChecklist = { period: { id: 'period-1', status: 'open' }, month_start: '2026-01-01', pending_events: 0, review_events: 0,
  unbalanced_journals: 0, unreconciled_bank_lines: 0, unresolved_cash_differences: 0, pending_approvals: 0,
  stock_allocation_differences: 0, stock_allocation_rows: [], ready: true };
const report = { kind: 'trial_balance' as const, from: null, through: '2026-01-31', rows: [{ account_id: 'cash', code: '1000', name: 'Cash', category: 'asset',
  debit_minor: '1000', credit_minor: '0', balance_minor: '1000' }], totals: { debit_minor: '1000', credit_minor: '1000' } };
function setup() { vi.mocked(accounting.getPeriodChecklist).mockResolvedValue(checklist); vi.mocked(accounting.getFinancialStatement).mockResolvedValue(report); }

it('shows the trial balance and period checklist and publishes only a ready month', async () => {
  setup(); await switchLanguage('en'); const actor = userEvent.setup(); renderPage(<AccountingReports />, { user });
  expect(await screen.findByRole('heading', { name: 'Financial reports and period close' })).toBeInTheDocument();
  // #991: the trial balance shows money, not the API's minor-unit integer - 1000 minor units is 10.00 in the clinic's currency.
  expect((await screen.findAllByText(/10\.00/)).length).toBeGreaterThan(0);
  await actor.click(screen.getByRole('button', { name: 'Publish month' }));
  await answerConfirm(actor, 'Publish this accounting month? The report version will be preserved.');
  expect(accounting.closeAccountingPeriod).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-01$/));
});

it('renders Arabic RTL and does not offer close when the checklist is blocked', async () => {
  setup(); vi.mocked(accounting.getPeriodChecklist).mockResolvedValue({ ...checklist, ready: false, review_events: 1 });
  await switchLanguage('ar'); renderPage(<AccountingReports />, { user: { ...user, permissions: user.permissions.filter((permission) => permission !== 'accounting:close') } });
  expect(await screen.findByRole('heading', { name: 'التقارير المالية وإقفال الفترة' })).toBeInTheDocument();
  expect(screen.getByText('يتطلب المراجعة')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'نشر الشهر' })).not.toBeInTheDocument();
  expect(document.documentElement.dir).toBe('rtl');
});

it('applies the selected report date range to the statement and CSV export', async () => {
  setup(); await switchLanguage('en'); renderPage(<AccountingReports />, { user });
  await screen.findByRole('heading', { name: 'Financial reports and period close' });
  fireEvent.change(screen.getByLabelText('Report from'), { target: { value: '2026-01-10' } });
  await waitFor(() => expect(accounting.getFinancialStatement).toHaveBeenLastCalledWith('trial_balance', expect.any(String), '2026-01-10'));
  fireEvent.change(screen.getByLabelText('Report through'), { target: { value: '2026-02-15' } });
  await waitFor(() => expect(accounting.getFinancialStatement).toHaveBeenLastCalledWith('trial_balance', '2026-02-15', '2026-01-10'));
  await userEvent.setup().click(screen.getByRole('button', { name: 'Export CSV' }));
  await waitFor(() => expect(accounting.downloadFinancialStatement).toHaveBeenCalledWith('trial_balance', '2026-02-15', '2026-01-10'));
});

it('offers patient/insurer and supplier aging as report types with the selected as-of date', async () => {
  setup(); await switchLanguage('en'); renderPage(<AccountingReports />, { user });
  await screen.findByRole('heading', { name: 'Financial reports and period close' });
  const selector = screen.getByLabelText('Financial statement');
  fireEvent.change(selector, { target: { value: 'receivable_aging' } });
  await waitFor(() => expect(accounting.getFinancialStatement).toHaveBeenLastCalledWith('receivable_aging', expect.any(String), expect.any(String)));
  expect(screen.getByRole('option', { name: 'Supplier payables aging' })).toBeInTheDocument();
});

it('offers profitability and allocation drill-down reports with their details', async () => {
  setup(); await switchLanguage('en'); renderPage(<AccountingReports />, { user });
  await screen.findByRole('heading', { name: 'Financial reports and period close' });
  const profitability = { ...report, kind: 'service_profitability' as const, rows: [{ dimension_id: 'service-1', dimension: 'Hygiene', revenue_minor: '20000',
    direct_cost_minor: '0', margin_before_allocation_minor: '20000', allocated_cost_minor: '6001', margin_after_allocation_minor: '13999',
    net_margin_basis_points: '6999', allocations: [{ dimension_id: 'service-1', dimension_name: 'Hygiene', amount_minor: '6001' }] }] };
  vi.mocked(accounting.getFinancialStatement).mockResolvedValue(profitability);
  fireEvent.change(screen.getByLabelText('Financial statement'), { target: { value: 'service_profitability' } });
  expect(await screen.findByText('Hygiene')).toBeInTheDocument();
  await userEvent.setup().click(screen.getByText('Allocation detail (1)'));
  expect(screen.getByText(/Hygiene: .*60\.01/)).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Management cost allocation detail' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Department profitability' })).toBeInTheDocument();
});

it('keeps the report controls responsive and exposes allocation drill-down through native keyboard semantics', async () => {
  setup(); await switchLanguage('en'); renderPage(<AccountingReports />, { user });
  await screen.findByRole('heading', { name: 'Financial reports and period close' });
  const filterCard = document.querySelector('.sm\\:grid-cols-2.lg\\:grid-cols-4');
  expect(filterCard).toBeInTheDocument(); // one-column mobile layout, two columns at sm, four at lg
  const tableCard = document.querySelector('.overflow-x-auto');
  expect(tableCard).toBeInTheDocument();
  const profitability = { ...report, kind: 'service_profitability' as const, rows: [{ dimension_id: 'service-1', dimension: 'Hygiene', revenue_minor: '100',
    direct_cost_minor: '0', margin_before_allocation_minor: '100', allocated_cost_minor: '10', margin_after_allocation_minor: '90', net_margin_basis_points: '9000',
    allocations: [{ dimension_id: 'service-1', dimension_name: 'Hygiene', amount_minor: '10' }] }] };
  vi.mocked(accounting.getFinancialStatement).mockResolvedValue(profitability);
  fireEvent.change(screen.getByLabelText('Financial statement'), { target: { value: 'service_profitability' } });
  const summary = await screen.findByText('Allocation detail (1)');
  expect(summary.tagName).toBe('SUMMARY');
  expect(summary.closest('details')).toBeInTheDocument();
  expect(summary).toHaveProperty('tabIndex', 0);
});

it('hides CSV export from users without the export permission', async () => {
  setup(); await switchLanguage('en'); renderPage(<AccountingReports />, { user: { ...user, permissions: user.permissions.filter((permission) => permission !== 'accounting:export') } });
  await screen.findByRole('heading', { name: 'Financial reports and period close' });
  expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
});
