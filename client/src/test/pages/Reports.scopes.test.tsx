import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import Reports from '../../pages/Reports';
import Dashboard from '../../pages/Dashboard';
import * as appointmentsApi from '../../api/appointments';
import * as billingApi from '../../api/billing';
import * as branchesApi from '../../api/branches';
import * as reportsApi from '../../api/reports';
import {
  appointmentsAnswer, byDoctorAnswer, byServiceAnswer, dashboardAnswer, noShowsAnswer, outstandingAnswer, patientsAnswer, revenueAnswer, overviewAnswer } from '../components/reports/fixtures';
import { localToday } from '../../utils/date';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { accountantUser, doctorWithReports, ownerWithReports } from '../components/reports/users';

// 031: the dashboard's onboarding card — a clinic that did not sign up on its own shows none.
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn(), todayStats: vi.fn() };
});
vi.mock('../../api/billing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/billing')>();
  return { ...actual, providerIncome: vi.fn() };
});
// Owner decision 2026-12-22: the reports read the clinic's first day of the week from its settings (Saturday here).
vi.mock('../../api/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/organizations')>()),
  get: vi.fn(async (id: string) => ({ id, name: 'Clinic', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en', status: 'active' as const, week_starts_on: 6 })),
}));
vi.mock('../../api/branches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/branches')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/reports')>();
  return {
    ...actual, dashboard: vi.fn(), revenue: vi.fn(), revenueByDoctor: vi.fn(), revenueByService: vi.fn(), patients: vi.fn(), appointments: vi.fn(),
    noShows: vi.fn(), outstanding: vi.fn(),
    // 079 WP-13 T081-01: the dashboard composes the overview now, so this suite answers that call too.
    overview: vi.fn(async () => overviewAnswer()),
  };
});
vi.mock('../../api/insurance-companies', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/insurance-companies')>()), list: vi.fn(async () => []) }));
vi.mock('../../api/waitlist', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/waitlist')>()), list: vi.fn(async () => []) }));

const OTHER_DOCTOR = '55555555-5555-4555-8555-555555555555';
const PROVIDERS = [{ id: '33333333-3333-4333-8333-333333333333', name: 'Sara Ali', name_ar: null }];

const AddressProbe = () => {
  const location = useLocation();
  return <output data-testid="address">{location.search}</output>;
};
const address = () => new URLSearchParams(screen.getByTestId('address').textContent ?? '');

const renderReports = (user: typeof ownerWithReports, route = '/reports') =>
  renderPage(
    <>
      <Reports />
      <AddressProbe />
    </>,
    { route, path: '/reports', user }
  );

const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);
const selectedTab = () => screen.getAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;

/** The doctor's answers: their own practice (`summary`) — no reconciling rows, no insurer figures, no acquisition. */
const ownAnswers = () => {
  vi.mocked(reportsApi.revenue).mockResolvedValue(revenueAnswer({ scope: 'summary' }));
  vi.mocked(reportsApi.revenueByDoctor).mockResolvedValue(byDoctorAnswer({ scope: 'summary', rows: [byDoctorAnswer().rows[0]], not_linked: null, insurers: null }));
  vi.mocked(reportsApi.patients).mockResolvedValue(patientsAnswer({ scope: 'summary', acquisition: null, converted: null }));
  vi.mocked(reportsApi.appointments).mockResolvedValue(appointmentsAnswer({ scope: 'summary', by_provider: [appointmentsAnswer().by_provider[0]] }));
};

/**
 * 025 US6 (FR-025–FR-027, D4; contracts/ui.md *Reports*, *TodayAtAGlance*): the reports shaped by role, end to end on the
 * page — the doctor's own practice (Revenue, Patients, Appointments; never the provider filter or another provider's
 * figures; *Open My income*; no acquisition), the accountant's money (Revenue, Outstanding; a link to another tab opens
 * Revenue), the owner everything.
 */
describe('<Reports> by role', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.revenue).mockReset().mockResolvedValue(revenueAnswer());
    vi.mocked(reportsApi.revenueByDoctor).mockReset().mockResolvedValue(byDoctorAnswer());
    vi.mocked(reportsApi.revenueByService).mockReset().mockResolvedValue(byServiceAnswer());
    vi.mocked(reportsApi.patients).mockReset().mockResolvedValue(patientsAnswer());
    vi.mocked(reportsApi.appointments).mockReset().mockResolvedValue(appointmentsAnswer());
    vi.mocked(reportsApi.noShows).mockReset().mockResolvedValue(noShowsAnswer());
    vi.mocked(reportsApi.outstanding).mockReset().mockResolvedValue(outstandingAnswer());
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({
      provider: null, providers: PROVIDERS, from: '', to: '', currency: 'SAR', billed: '0.00', collected: '0.00', by_day: [], by_service: [],
    });
  });

  describe('the doctor (summary)', () => {
    beforeEach(ownAnswers);

    it('offers Revenue, Patients and Appointments; a link to Outstanding opens Revenue', async () => {
      renderReports(doctorWithReports, '/reports?tab=outstanding');
      expect(tabNames()).toEqual(['Revenue', 'Patients', 'Appointments']);
      expect(selectedTab()).toBe('Revenue');
      await waitFor(() => expect(address().get('tab')).toBe('revenue'));
      expect(reportsApi.outstanding).not.toHaveBeenCalled();
    });

    it('never offers the provider filter and never asks for another provider, whatever the address says', async () => {
      renderReports(doctorWithReports, `/reports?tab=revenue&provider_id=${OTHER_DOCTOR}`);
      expect(await screen.findByRole('region', { name: t('reports.revenue.by_period') })).toBeInTheDocument();
      expect(screen.queryByLabelText(t('reports.filters.provider'))).toBeNull();
      expect(reportsApi.revenue).toHaveBeenCalled();
      for (const [params] of vi.mocked(reportsApi.revenue).mock.calls) expect(params).not.toHaveProperty('provider_id', OTHER_DOCTOR);
      await userEvent.click(screen.getByRole('tab', { name: 'Appointments' }));
      await screen.findByRole('region', { name: t('reports.appointments.by_status') });
      expect(screen.queryByLabelText(t('reports.filters.provider'))).toBeNull();
      for (const [params] of vi.mocked(reportsApi.appointments).mock.calls) expect(params).not.toHaveProperty('provider_id', OTHER_DOCTOR);
      expect(billingApi.providerIncome).not.toHaveBeenCalled();
    });

    it('shows their own row in By doctor with Open My income — no Not linked or Insurance companies rows', async () => {
      renderReports(doctorWithReports, '/reports?tab=revenue');
      const doctors = await screen.findByRole('region', { name: t('reports.revenue.by_doctor') });
      await waitFor(() => expect(within(doctors).getByText('Sara Ali')).toBeInTheDocument());
      expect(within(doctors).queryByRole('button', { name: 'Sara Ali' })).toBeNull();
      expect(within(doctors).queryByText(t('reports.revenue.not_linked'))).toBeNull();
      expect(within(doctors).queryByText(t('reports.revenue.insurers'))).toBeNull();
      expect(within(doctors).getByRole('link', { name: t('reports.revenue.open_my_income') })).toHaveAttribute('href', '/billing/income');
    });

    it('shows no acquisition on Patients and no By doctor table on Appointments', async () => {
      renderReports(doctorWithReports, '/reports?tab=patients');
      expect(await screen.findByRole('region', { name: t('reports.patients.trend') })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: t('reports.patients.acquisition') })).toBeNull();
      await userEvent.click(screen.getByRole('tab', { name: 'Appointments' }));
      expect(await screen.findByRole('region', { name: t('reports.appointments.by_status') })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: t('reports.appointments.by_doctor') })).toBeNull();
    });
  });

  describe('the accountant (financial)', () => {
    it('offers Revenue and Outstanding; a link to Appointments opens Revenue', async () => {
      renderReports(accountantUser, '/reports?tab=appointments');
      expect(tabNames()).toEqual(['Revenue', 'Outstanding']);
      expect(selectedTab()).toBe('Revenue');
      await waitFor(() => expect(address().get('tab')).toBe('revenue'));
      expect(reportsApi.appointments).not.toHaveBeenCalled();
      expect(reportsApi.noShows).not.toHaveBeenCalled();
    });

    it('opens Revenue for a link to Patients too', async () => {
      renderReports(accountantUser, '/reports?tab=patients');
      expect(selectedTab()).toBe('Revenue');
      await waitFor(() => expect(address().get('tab')).toBe('revenue'));
      expect(reportsApi.patients).not.toHaveBeenCalled();
    });

    it('may filter by provider on Revenue and reads the outstanding list', async () => {
      renderReports(accountantUser, '/reports?tab=revenue');
      expect(await screen.findByRole('option', { name: 'Sara Ali' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('tab', { name: 'Outstanding' }));
      expect(await screen.findByRole('region', { name: t('reports.outstanding.list') })).toBeInTheDocument();
    });
  });

  it('gives the owner every tab and the provider filter', async () => {
    renderReports(ownerWithReports);
    expect(screen.getByRole('button', { name: 'Review historical refunds' })).toBeInTheDocument();
    expect(tabNames()).toEqual(['Revenue', 'Patients', 'Appointments', 'Outstanding']);
    expect(await screen.findByRole('option', { name: 'Sara Ali' })).toBeInTheDocument();
  });
});

describe('the doctor\'s home page (My day at a glance)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({ date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [] });
    vi.mocked(appointmentsApi.todayStats).mockReset().mockResolvedValue({ booked: 0, awaiting_payment: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0 });
    vi.mocked(reportsApi.dashboard).mockReset().mockResolvedValue(
      dashboardAnswer({
        scope: 'summary',
        money: { ...dashboardAnswer().money, revenue_today: { total: '300.00', patients: '300.00', insurers: null }, insurers_owe: null },
      })
    );
  });

  it('leads the outstanding figure to My income and hides Insurers owe', async () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: doctorWithReports });
    const card = await screen.findByRole('region', { name: t('dashboard.glance.title_own') });
    // The card opens on its one-line summary; the figures are behind *Show details*.
    await userEvent.click(await within(card).findByRole('button', { name: t('dashboard.glance.show_details') }));
    await waitFor(() => expect(within(card).getByTestId('glance-outstanding')).toBeInTheDocument());
    expect(within(within(card).getByTestId('glance-outstanding')).getByRole('link')).toHaveAttribute('href', '/billing/income');
    expect(within(card).queryByTestId('glance-insurers_owe')).toBeNull();
  });
});
