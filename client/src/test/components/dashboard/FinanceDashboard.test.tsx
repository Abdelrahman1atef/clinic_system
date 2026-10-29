import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { FinanceDashboard } from '../../../components/dashboard/FinanceDashboard';
import * as reportsApi from '../../../api/reports';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { dashboardAnswer } from '../reports/fixtures';
import { accountantUser } from '../reports/users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, dashboard: vi.fn() };
});

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

/** The accountant's answer: the money only (`financial`). */
const financeAnswer = () => dashboardAnswer({ scope: 'financial', appointments: null, patients: null });

const render = (user = accountantUser) =>
  renderPage(<FinanceDashboard />, { route: '/dashboard', path: '/dashboard', user, extraRoutes: <Route path="*" element={<Where />} /> });

const figures = () => screen.findByRole('region', { name: t('dashboard.finance.figures') });

/**
 * 025 US6 (FR-004, FR-006, FR-007; contracts/ui.md *FinanceDashboard*): the accountant's home page — the day's and the
 * month's money instead of placeholder zeros, each figure a link to what is behind it, the accounts desk's quick links,
 * *As of* + *Refresh*, and the last figures kept with a notice when a reload fails.
 */
describe('<FinanceDashboard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.dashboard).mockReset().mockResolvedValue(financeAnswer());
  });

  it('greets the user and shows today\'s revenue, the month, outstanding and insurers owe', async () => {
    render();
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Amr Accounts/ })).toBeInTheDocument();
    const region = await figures();
    await waitFor(() => expect(within(region).getByText(/1,700\.00/)).toBeInTheDocument());
    expect(reportsApi.dashboard).toHaveBeenCalledWith(expect.objectContaining({ fresh: false }));
    expect(within(region).getByText(t('dashboard.glance.revenue_today'))).toBeInTheDocument();
    expect(within(region).getByText(/of which .*1,000\.00 from insurance companies/)).toBeInTheDocument();
    expect(within(region).getByText(t('dashboard.finance.mtd_net_billed'))).toBeInTheDocument();
    expect(within(region).getByText(/18,250\.00/)).toBeInTheDocument();
    expect(within(region).getByText(/15,020\.00/)).toBeInTheDocument();
    expect(within(region).getByText('Collection ratio 82.3%')).toBeInTheDocument();
    expect(within(region).getByText(/650\.00/)).toBeInTheDocument();
    expect(within(region).getByText(/200\.00 overdue/)).toBeInTheDocument();
    expect(within(region).getByText(/3,400\.00/)).toBeInTheDocument();
    // No placeholder figures.
    expect(screen.queryByText("Today's Appointments")).toBeNull();
    expect(screen.getByTestId('generated-at')).toHaveTextContent(/^As of/);
  });

  it.each([
    ["Today's revenue", '/reports?tab=revenue&period=today'],
    ['Net billed this month', '/reports?tab=revenue&period=this_month'],
    ['Collected this month', '/reports?tab=revenue&period=this_month'],
    ['Outstanding', '/reports?tab=outstanding'],
    ['Insurers owe', '/billing/receivables'],
  ])('opens what is behind %s in one click', async (label, target) => {
    render();
    const region = await figures();
    await waitFor(() => expect(within(region).getByText(label)).toBeInTheDocument());
    await userEvent.click(within(region).getByText(label));
    expect(screen.getByTestId('where')).toHaveTextContent(target);
  });

  it('offers the quick links the grants allow', async () => {
    render();
    const links = await screen.findByRole('region', { name: t('dashboard.finance.quick_links') });
    expect(within(links).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/reports', '/billing/cash-summary', '/billing/invoices', '/billing/receivables',
    ]);
  });

  it('leaves out the links a custom role may not open', async () => {
    const clerk = { ...accountantUser, permissions: ['reports:read'], scopes: { 'reports:read': 'financial' } };
    render(clerk);
    const links = await screen.findByRole('region', { name: t('dashboard.finance.quick_links') });
    expect(within(links).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/reports']);
    // *Insurers owe* is shown but leads nowhere without Income Read (050; was Invoices Read).
    const region = await figures();
    await waitFor(() => expect(within(region).getByText('Insurers owe')).toBeInTheDocument());
    expect(within(region).getByText('Insurers owe').closest('a')).toBeNull();
  });

  // 050 (MVP v1.48 §20, §12 rule 37): the whole day's cash needs full Payments Read; below it the link is *My collections*.
  // Provider income and the receivables follow Income Read, not Invoices Read.
  it('050: Payments Read (a) gets My collections instead of the cash summary; Invoices Read without Income Read opens no receivables', async () => {
    const cashier = {
      ...accountantUser,
      permissions: ['reports:read', 'invoices:read', 'payments:read'],
      scopes: { 'reports:read': 'financial', 'invoices:read': 'all', 'payments:read': 'own' },
    };
    render(cashier);
    const links = await screen.findByRole('region', { name: t('dashboard.finance.quick_links') });
    expect(within(links).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/reports', '/billing/collections', '/billing/invoices']);
    const region = await figures();
    await waitFor(() => expect(within(region).getByText('Insurers owe')).toBeInTheDocument());
    expect(within(region).getByText('Insurers owe').closest('a')).toBeNull();
  });

  it('recomputes on Refresh', async () => {
    render();
    await figures();
    await waitFor(() => expect(screen.getByTestId('generated-at')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: t('reports.refresh') }));
    await waitFor(() => expect(reportsApi.dashboard).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
  });

  it('keeps the last figures with a notice when a reload fails', async () => {
    render();
    const region = await figures();
    await waitFor(() => expect(within(region).getByText(/1,700\.00/)).toBeInTheDocument());
    vi.mocked(reportsApi.dashboard).mockRejectedValue(new Error('down'));
    await userEvent.click(screen.getByRole('button', { name: t('reports.refresh') }));
    expect(await screen.findByText(/^The figures could not be refreshed\. Showing the figures from/)).toBeInTheDocument();
    expect(within(region).getByText(/1,700\.00/)).toBeInTheDocument();
  });

  it('says so when the first load fails', async () => {
    vi.mocked(reportsApi.dashboard).mockRejectedValue(new Error('down'));
    render();
    expect(await screen.findByText(t('dashboard.glance.load_failed'))).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    render();
    const region = await figures();
    await waitFor(() => expect(within(region).getByText(t('dashboard.finance.mtd_collected'))).toBeInTheDocument());
    expect(screen.getByRole('region', { name: t('dashboard.finance.quick_links') })).toBeInTheDocument();
  });
});
