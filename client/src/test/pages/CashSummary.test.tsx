import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CashSummary from '../../pages/CashSummary';
import * as billingApi from '../../api/billing';
import * as branchesApi from '../../api/branches';
import * as cashApi from '../../api/cash-counts';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, receptionistUser } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';
import { localToday } from '../../utils/date';
import * as reportEventsApi from '../../api/report-events';
import { printPdf } from '../../components/billing/reportHeaders';

vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), cashSummary: vi.fn() }));
vi.mock('../../api/branches');
vi.mock('../../api/report-events');
vi.mock('../../components/billing/reportHeaders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/billing/reportHeaders')>()),
  loadOrganizationHeader: vi.fn(async () => null),
  printPdf: vi.fn(async () => undefined),
}));
vi.mock('../../reports/CashSummaryReport', () => ({ buildCashSummaryReportBlob: vi.fn(async () => new Blob(['%PDF'])) }));
vi.mock('../../api/cash-counts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/cash-counts')>()),
  cashCountsApi: { position: vi.fn(), list: vi.fn(), get: vi.fn(), count: vi.fn(), review: vi.fn(), void: vi.fn() },
}));

const person = { id: 'u1', name: 'Aya Accounts', name_ar: null };
const row = (id: string, kind: 'payment' | 'refund', amount: string, method: string): billingApi.CashRow => ({
  id, payment_number: `PAY-0000${id}`, kind, amount, payment_method: method, reference_number: null, refund_reason: null,
  invoice: { id: 'i1', invoice_number: 'INV-2026-00001' }, patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-1' }, receiver: person,
});

const data = (): billingApi.CashSummary => ({
  date: localToday(),
  branch_id: 'br1',
  currency: 'SAR',
  by_method: [
    { method: 'card', received: '20.00', refunded: '0.00', net: '20.00' },
    { method: 'cash', received: '40.00', refunded: '5.00', net: '35.00' },
  ],
  by_receiver: [{ receiver: person, received: '60.00', refunded: '5.00', net: '55.00' }],
  payments: [row('1', 'payment', '40.00', 'cash'), row('2', 'payment', '20.00', 'card')],
  refunds: [row('3', 'refund', '5.00', 'cash')],
  total_received: '60.00',
  total_refunded: '5.00',
  net: '55.00',
});

const accounts = (extra: string[] = []) => ({
  ...adminUser,
  permissions: [...adminUser.permissions, 'payments:read', ...extra],
  scopes: { ...adminUser.scopes, 'payments:read': 'all', ...Object.fromEntries(extra.map((p) => [p, 'all'])) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});

const render = (user = accounts()) => renderPage(<CashSummary />, { route: '/billing/cash-summary', path: '/billing/cash-summary', user: user as typeof adminUser });

/** 022 US9 (contracts/ui.md *CashSummary*): the day's cash by method and receiver, refunds apart, with Print. */
describe('<CashSummary>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(billingApi.cashSummary).mockReset().mockResolvedValue(data());
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
    vi.mocked(printPdf).mockClear();
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([
      { id: 'br1', name: 'Main' } as branchesApi.Branch,
      { id: 'br2', name: 'North' } as branchesApi.Branch,
    ]);
  });

  it('opens on today for the signed-in branch: totals, by method, by receiver and the rows with the refund apart', async () => {
    render();
    expect(await screen.findByText('PAY-00001')).toBeInTheDocument();
    expect(billingApi.cashSummary).toHaveBeenCalledWith({ date: localToday(), branch_id: 'br1' });
    expect(screen.getAllByText('Received')[0].parentElement).toHaveTextContent(/60\.00/);
    expect(screen.getAllByText('Cash').length).toBeGreaterThan(0);
    const refundRow = screen.getByText('PAY-00003').closest('tr') as HTMLElement;
    expect(within(refundRow).getByText(/^-/)).toHaveTextContent(/5\.00/);
    expect(within(screen.getByText('PAY-00001').closest('tr') as HTMLElement).getByRole('link', { name: 'INV-2026-00001' })).toHaveAttribute('href', '/billing/invoices/i1');
  });

  it('changing the date or the branch reads again', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('PAY-00001');
    await u.selectOptions(await screen.findByRole('combobox', { name: 'Branch' }), 'br2');
    await waitFor(() => expect(billingApi.cashSummary).toHaveBeenLastCalledWith({ date: localToday(), branch_id: 'br2' }));
    const date = screen.getByLabelText('Date');
    await u.clear(date);
    await u.type(date, '2026-01-02');
    await waitFor(() => expect(billingApi.cashSummary).toHaveBeenLastCalledWith({ date: '2026-01-02', branch_id: 'br2' }));
  });

  it('an empty day shows the empty state, and Print is offered once a summary is loaded', async () => {
    vi.mocked(billingApi.cashSummary).mockResolvedValue({ ...data(), by_method: [], by_receiver: [], payments: [], refunds: [], total_received: '0.00', total_refunded: '0.00', net: '0.00' });
    render();
    expect((await screen.findAllByText('No payments on this day')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
  });

  // 062 (FR-052): the day's cash summary print is recorded (no patient) before the print starts.
  it('records the cash_summary report event before printing', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('PAY-00001');
    await u.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'cash_summary', format: 'pdf' });
    expect(vi.mocked(reportEventsApi.recordReportEvent).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(printPdf).mock.invocationCallOrder[0]);
  });

  // 025 (FR-015): a revenue report's day row opens the cash summary of that day, on the report's branch.
  it('opens on the day and branch of the address (?date=, ?branch_id=) — a revenue report\'s day row', async () => {
    const north = '22222222-2222-4222-8222-222222222222';
    vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'br1', name: 'Main' } as branchesApi.Branch, { id: north, name: 'North' } as branchesApi.Branch]);
    renderPage(<CashSummary />, { route: `/billing/cash-summary?date=2026-09-03&branch_id=${north}`, path: '/billing/cash-summary', user: accounts() as typeof adminUser });
    await waitFor(() => expect(billingApi.cashSummary).toHaveBeenCalledWith({ date: '2026-09-03', branch_id: north }));
    expect(screen.getByLabelText('Date')).toHaveValue('2026-09-03');
    expect(await screen.findByRole('combobox', { name: 'Branch' })).toHaveValue(north);
  });

  it('ignores an address that is not a day or a branch id: today and the signed-in branch', async () => {
    renderPage(<CashSummary />, { route: '/billing/cash-summary?date=2026-02-30&branch_id=north', path: '/billing/cash-summary', user: accounts() as typeof adminUser });
    await waitFor(() => expect(billingApi.cashSummary).toHaveBeenCalledWith({ date: localToday(), branch_id: 'br1' }));
    expect(billingApi.cashSummary).toHaveBeenCalledTimes(1);
  });

  it('is reachable from the sidebar: a Cash summary item behind payments:read at full scope (050)', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/cash-summary');
    expect(item).toMatchObject({ labelKey: 'nav.cash_summary', permissions: ['payments:read'], fullScope: true });
    expect(receptionistUser.permissions).not.toContain('payments:read');
  });

  // v1.63.13 (MVP §12 rule 47): *Count cash* on each person's row, for Cash Counts Record holders only - one click opens the position.
  it('offers Count cash on each receiver row only with cash_counts:record, and opens the position of that cashier in the summary branch', async () => {
    const u = userEvent.setup();
    vi.mocked(cashApi.cashCountsApi.position).mockReset().mockResolvedValue({
      branch: { id: 'br1', name: 'Main', name_ar: null }, cashier: { ...person, employee_number: null }, currency: 'SAR', previous_count_id: null, period_from: null, baseline: true,
      opening_amount: null, cash_received: null, cash_refunded: null, expected_amount: null, non_cash: [],
    });
    const { unmount } = render();
    await screen.findByText('PAY-00001');
    expect(screen.queryByRole('button', { name: /Count cash/ })).toBeNull();
    unmount();

    render(accounts(['cash_counts:read', 'cash_counts:record']));
    await screen.findByText('PAY-00001');
    await u.click(screen.getByRole('button', { name: 'Count cash of Aya Accounts' }));
    expect(await screen.findByText(/Baseline — nothing to compare yet/)).toBeInTheDocument();
    expect(cashApi.cashCountsApi.position).toHaveBeenCalledWith({ cashier_id: 'u1', branch_id: 'br1' });
  });

  // v1.63.13 (rule 47): nobody counts their own cash - no button on the reader's own row, the Owner excepted.
  it('does not offer Count cash on the own row of the reader unless they are the Owner', async () => {
    render({ ...accounts(['cash_counts:read', 'cash_counts:record']), roles: ['accountant'] });
    await screen.findByText('PAY-00001');
    expect(screen.queryByRole('button', { name: /Count cash/ })).toBeNull();
  });

  // 050 (MVP v1.48 §12 rule 37, US5): each receiver opens their collections of the day and branch, where the slip prints.
  it('each name in By receiver opens that person\'s collections of the summary\'s day and branch', async () => {
    render();
    await screen.findByText('PAY-00001');
    const links = screen.getAllByRole('link', { name: 'Aya Accounts' });
    expect(links).toHaveLength(1);
    const href = links[0].getAttribute('href') ?? '';
    expect(href.startsWith('/billing/collections?')).toBe(true);
    expect(Object.fromEntries(new URLSearchParams(href.split('?')[1]))).toEqual({ received_by: 'u1', date: localToday(), branch_id: 'br1' });
  });
});
