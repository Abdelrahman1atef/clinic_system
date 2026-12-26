import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import Reports from '../../pages/Reports';
import { AppRoutes } from '../../App';
import * as billingApi from '../../api/billing';
import * as branchesApi from '../../api/branches';
import * as reportsApi from '../../api/reports';
import { visibleSections } from '../../layout/navigation';
import {
  appointmentsAnswer, byDoctorAnswer, byServiceAnswer, noShowsAnswer, outstandingAnswer, patientsAnswer, revenueAnswer,
} from '../components/reports/fixtures';
import { presetRange } from '../../components/reports/periods';
import { DEFAULT_WEEK_STARTS_ON } from '../../utils/date';
import { localToday } from '../../utils/date';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { accountantUser, assistantUser, doctorWithReports, ownerWithReports, receptionistUser } from '../components/reports/users';

// 031: the dashboard's onboarding card — a clinic that did not sign up on its own shows none.
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));
vi.mock('../../api/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/organizations')>()),
  fetchLogo: vi.fn(async () => { throw new Error('No logo'); }),
  // Owner decision 2026-12-22: the reports read the clinic's first day of the week from its settings (Saturday here).
  get: vi.fn(async (id: string) => ({ id, name: 'Clinic', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en', status: 'active' as const, week_starts_on: 6 })),
}));
vi.mock('../../api/alerts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/alerts')>()), alertsApi: { list: vi.fn(async () => ({ count: 0, items: [] })) } }));
vi.mock('../../api/notifications', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/notifications')>()), notificationsApi: { list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null })), markRead: vi.fn(), markAllRead: vi.fn() } }));
vi.mock('../../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/auth')>()), memberships: vi.fn(async () => []), tenantStatus: vi.fn(async () => ({ status: 'active' })) }));
vi.mock('../../api/dev-clock', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/dev-clock')>()), getClock: vi.fn(async () => { throw new Error('Development clock is not enabled in this fixture'); }) }));
vi.mock('../../api/billing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/billing')>();
  return { ...actual, providerIncome: vi.fn(), toCollect: vi.fn(async () => ({ items: [], count: 0, skip: 0, take: 20, currency: 'SAR', latest: null })) };
});
vi.mock('../../api/branches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/branches')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/reports')>();
  return {
    ...actual, revenue: vi.fn(), revenueByDoctor: vi.fn(), revenueByService: vi.fn(), patients: vi.fn(), appointments: vi.fn(), noShows: vi.fn(), outstanding: vi.fn(),
  };
});

const BRANCHES = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Main', name_ar: 'الرئيسي' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'North', name_ar: null },
] as unknown as branchesApi.Branch[];
const PROVIDERS = [{ id: '33333333-3333-4333-8333-333333333333', name: 'Sara Ali', name_ar: null }];

/** Shows the page's address, so the tests can read what the filters wrote. */
const AddressProbe = () => {
  const location = useLocation();
  return <output data-testid="address">{location.search}</output>;
};
const address = () => new URLSearchParams(screen.getByTestId('address').textContent ?? '');

const renderReports = (user = ownerWithReports, route = '/reports') =>
  renderPage(
    <>
      <Reports />
      <AddressProbe />
    </>,
    { route, path: '/reports', user }
  );

const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);
const selectedTab = () => screen.getAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;

const mockRevenue = () => {
  vi.mocked(reportsApi.revenue).mockReset().mockResolvedValue(revenueAnswer());
  vi.mocked(reportsApi.revenueByDoctor).mockReset().mockResolvedValue(byDoctorAnswer());
  vi.mocked(reportsApi.revenueByService).mockReset().mockResolvedValue(byServiceAnswer());
  vi.mocked(reportsApi.patients).mockReset().mockResolvedValue(patientsAnswer());
  vi.mocked(reportsApi.appointments).mockReset().mockResolvedValue(appointmentsAnswer());
  vi.mocked(reportsApi.noShows).mockReset().mockResolvedValue(noShowsAnswer());
  vi.mocked(reportsApi.outstanding).mockReset().mockResolvedValue(outstandingAnswer());
};

/** 025 T012 (research R12, contracts/ui.md *Reports*, FR-027, FR-031, FR-040). */
describe('<Reports>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    mockRevenue();
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue(BRANCHES);
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({
      provider: null, providers: PROVIDERS, from: '', to: '', currency: 'SAR', billed: '0.00', collected: '0.00', by_day: [], by_service: [],
    });
  });

  it('gives the owner every tab in the Owner order, Revenue first, on This month', async () => {
    renderReports();
    expect(screen.getByRole('heading', { level: 1, name: t('reports.page.title') })).toBeInTheDocument();
    expect(tabNames()).toEqual(['Revenue', 'Patients', 'Appointments', 'Outstanding']);
    expect(selectedTab()).toBe('Revenue');
    expect(screen.getByRole('radio', { name: 'This month' })).toHaveAttribute('aria-checked', 'true');
    // Several branches → the branch filter; Owner on Revenue → the provider filter.
    expect(await screen.findByLabelText(t('reports.filters.branch'))).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'Sara Ali' })).toBeInTheDocument();
  });

  it('gives the doctor their practice — no Outstanding, never the provider filter', async () => {
    renderReports(doctorWithReports);
    expect(tabNames()).toEqual(['Revenue', 'Patients', 'Appointments']);
    expect(screen.getByText(t('reports.page.subtitle_summary'))).toBeInTheDocument();
    await screen.findByLabelText(t('reports.filters.branch'));
    expect(screen.queryByLabelText(t('reports.filters.provider'))).toBeNull();
    expect(billingApi.providerIncome).not.toHaveBeenCalled();
  });

  it('gives the accountant Revenue and Outstanding, and opens Revenue for a refused tab', async () => {
    renderReports(accountantUser, '/reports?tab=appointments&period=last_month');
    expect(tabNames()).toEqual(['Revenue', 'Outstanding']);
    expect(selectedTab()).toBe('Revenue');
    await waitFor(() => expect(address().get('tab')).toBe('revenue'));
    expect(address().get('period')).toBe('last_month');
  });

  it('opens the first allowed tab for an unknown one', async () => {
    renderReports(ownerWithReports, '/reports?tab=profit');
    expect(selectedTab()).toBe('Revenue');
    await waitFor(() => expect(address().get('tab')).toBe('revenue'));
  });

  it('reads the tab and a custom period from the address', () => {
    renderReports(ownerWithReports, '/reports?tab=patients&period=custom&from=2026-09-01&to=2026-09-15&group_by=week');
    expect(selectedTab()).toBe('Patients');
    expect(screen.getByRole('radio', { name: 'Custom' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText(t('reports.filters.from'))).toHaveValue('2026-09-01');
    expect(screen.getByLabelText(t('reports.filters.to'))).toHaveValue('2026-09-15');
    expect(within(screen.getByRole('radiogroup', { name: t('reports.filters.group_by') })).getByRole('radio', { name: 'Week' })).toHaveAttribute('aria-checked', 'true');
  });

  it('writes every change to the address and keeps the filters across tabs', async () => {
    renderReports();
    await userEvent.click(screen.getByRole('tab', { name: 'Appointments' }));
    expect(address().get('tab')).toBe('appointments');
    await userEvent.click(screen.getByRole('radio', { name: 'Last month' }));
    expect(address().get('period')).toBe('last_month');
    expect(address().get('from')).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    const lastMonth = presetRange('last_month', localToday(), DEFAULT_WEEK_STARTS_ON);
    expect(address().get('period')).toBe('custom');
    expect(address().get('from')).toBe(lastMonth.from);
    expect(address().get('to')).toBe(lastMonth.to);
    await userEvent.click(within(screen.getByRole('radiogroup', { name: t('reports.filters.group_by') })).getByRole('radio', { name: 'Week' }));
    expect(address().get('group_by')).toBe('week');
    await userEvent.selectOptions(await screen.findByLabelText(t('reports.filters.branch')), BRANCHES[1].id);
    expect(address().get('branch_id')).toBe(BRANCHES[1].id);
    await userEvent.click(screen.getByRole('tab', { name: 'Revenue' }));
    expect(Object.fromEntries(address())).toEqual({
      tab: 'revenue', period: 'custom', from: lastMonth.from, to: lastMonth.to, group_by: 'week', branch_id: BRANCHES[1].id,
    });
    expect(screen.getByLabelText(t('reports.filters.from'))).toHaveValue(lastMonth.from);
  });

  it('shows no period on Outstanding (balances as they stand)', () => {
    renderReports(ownerWithReports, '/reports?tab=outstanding');
    expect(screen.queryByRole('radiogroup', { name: t('reports.filters.period') })).toBeNull();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderReports();
    expect(tabNames()).toEqual(['الإيرادات', 'المرضى', 'المواعيد', 'المستحقات']);
    expect(screen.getByRole('radio', { name: 'هذا الشهر' })).toHaveAttribute('aria-checked', 'true');
  });

  // 025 T022 (US2): the Revenue tab with the page's filters, *As of* in the header, a doctor row narrowing the page.
  it('runs the Revenue tab on the page\'s filters; the header shows when its figures were worked out', async () => {
    renderReports(ownerWithReports, '/reports?tab=revenue&period=custom&from=2026-10-01&to=2026-10-03');
    expect(await screen.findByRole('region', { name: t('reports.revenue.by_period') })).toBeInTheDocument();
    expect(reportsApi.revenue).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-10-01', to: '2026-10-03', group_by: 'day', fresh: false }));
    expect(await screen.findByTestId('generated-at')).toHaveTextContent(/^As of/);
    await userEvent.click(screen.getByRole('button', { name: t('reports.refresh') }));
    await waitFor(() => expect(reportsApi.revenue).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
  });

  // SC-002 (§1 Owner workflow): revenue → patients → appointments, one click each, on the same period.
  it('follows the Owner workflow tab by tab on the same period', async () => {
    renderReports(ownerWithReports, '/reports?tab=revenue&period=custom&from=2026-10-01&to=2026-10-03');
    expect(await screen.findByRole('region', { name: t('reports.revenue.by_period') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Patients' }));
    expect(await screen.findByRole('region', { name: t('reports.patients.trend') })).toBeInTheDocument();
    expect(reportsApi.patients).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: undefined, fresh: false });
    await userEvent.click(screen.getByRole('tab', { name: 'Appointments' }));
    expect(await screen.findByRole('region', { name: t('reports.appointments.by_status') })).toBeInTheDocument();
    expect(reportsApi.appointments).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-10-01', to: '2026-10-03', group_by: 'day' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Outstanding' }));
    expect(await screen.findByRole('region', { name: t('reports.outstanding.list') })).toBeInTheDocument();
    expect(reportsApi.outstanding).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));
  });

  it('filters the appointment report to a doctor from their row', async () => {
    renderReports(ownerWithReports, '/reports?tab=appointments');
    const doctors = await screen.findByRole('region', { name: t('reports.appointments.by_doctor') });
    await userEvent.click(within(doctors).getByRole('button', { name: 'Sara Ali' }));
    await waitFor(() => expect(address().get('provider_id')).toBe('33333333-3333-4333-8333-333333333333'));
    await waitFor(() => expect(reportsApi.appointments).toHaveBeenLastCalledWith(expect.objectContaining({ provider_id: '33333333-3333-4333-8333-333333333333' })));
  });

  it('filters the whole page to a doctor from their row (one click)', async () => {
    renderReports(ownerWithReports, '/reports?tab=revenue');
    const doctors = await screen.findByRole('region', { name: t('reports.revenue.by_doctor') });
    await userEvent.click(await within(doctors).findByRole('button', { name: 'Sara Ali' }));
    await waitFor(() => expect(address().get('provider_id')).toBe('33333333-3333-4333-8333-333333333333'));
    await waitFor(() => expect(reportsApi.revenue).toHaveBeenLastCalledWith(expect.objectContaining({ provider_id: '33333333-3333-4333-8333-333333333333' })));
  });
});

describe('Reports navigation and route (FR-040)', () => {
  const navOf = (user: typeof ownerWithReports) => visibleSections((pairs) => pairs.some((p) => user.permissions.includes(p))).flatMap((s) => s.items.map((i) => i.to));

  beforeEach(async () => {
    await switchLanguage('en');
    mockRevenue();
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({
      provider: null, providers: [], from: '', to: '', currency: 'SAR', billed: '0.00', collected: '0.00', by_day: [], by_service: [],
    });
  });

  it('shows Reports right after Dashboard for Owner, Doctor and Accountant; never for Receptionist or Assistant', () => {
    for (const user of [ownerWithReports, doctorWithReports, accountantUser]) {
      const items = navOf(user);
      expect(items.indexOf('/reports')).toBe(items.indexOf('/dashboard') + 1);
    }
    expect(navOf(receptionistUser)).not.toContain('/reports');
    expect(navOf(assistantUser)).not.toContain('/reports');
  });

  it('opens the page at /reports for a Reports Read holder', async () => {
    renderPage(<AppRoutes />, { route: '/reports', path: '*', user: accountantUser });
    expect(await screen.findByRole('heading', { name: t('reports.page.title'), level: 1 }, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Reports/ })).toHaveAttribute('aria-current', 'page');
  });

  it('sends a user without the grant to the dashboard', async () => {
    renderPage(<AppRoutes />, { route: '/reports', path: '*', user: receptionistUser });
    // The dashboard is current in the menu (and its workspace tab — two links, one name).
    await waitFor(() => expect(screen.getAllByRole('link', { name: /Dashboard/ }).some((link) => link.getAttribute('aria-current') === 'page')).toBe(true));
    expect(screen.queryByRole('heading', { name: t('reports.page.title'), level: 1 })).toBeNull();
    expect(screen.queryByRole('link', { name: /Reports/ })).toBeNull();
  });
});
