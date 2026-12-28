import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Dashboard from '../../pages/Dashboard';
import * as appointmentsApi from '../../api/appointments';
import * as reportsApi from '../../api/reports';
import * as insuranceCompaniesApi from '../../api/insurance-companies';
import * as waitlistApi from '../../api/waitlist';
import { flushRouteCommit, renderPage } from '../render';
import { adminUser, doctorUser, receptionistUser } from '../mocks/api';
import { localToday } from '../../utils/date';
import { t } from '../setup';
import { dashboardAnswer, overviewAnswer } from '../components/reports/fixtures';
import { accountantUser } from '../components/reports/users';

// 031: the dashboard's onboarding card — a clinic that did not sign up on its own shows none.
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn(), todayStats: vi.fn() };
});
vi.mock('../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/reports')>();
  // 079 WP-13 T081-01: the dashboard now composes the overview, so every suite that renders it has to answer that call - the guard that fails on an
  // unmocked request stays strict rather than being relaxed.
  return { ...actual, dashboard: vi.fn(), overview: vi.fn(async () => overviewAnswer()) };
});
vi.mock('../../api/insurance-companies', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/insurance-companies')>()),
  list: vi.fn(async () => []),
}));
vi.mock('../../api/waitlist', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/waitlist')>()),
  list: vi.fn(async () => []),
}));

/** A custom role with neither Appointments Read nor Reports Read (025 FR-005). */
const clerk = {
  ...adminUser,
  id: 'u9',
  first_name: 'Aya',
  last_name: 'Clerk',
  roles: ['clerk'],
  is_provider: false,
  permissions: ['patients:read', 'services:read'],
  scopes: { 'patients:read': 'all', 'services:read': 'all' } as Record<string, string> | undefined,
};

describe('<Dashboard>', () => {
  beforeEach(() => {
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(waitlistApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({ date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [] });
    vi.mocked(appointmentsApi.todayStats).mockReset().mockResolvedValue({ booked: 0, awaiting_payment: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0 });
    vi.mocked(reportsApi.dashboard).mockReset().mockResolvedValue(dashboardAnswer({ scope: 'financial', appointments: null, patients: null }));
  });

  it('greets a user with neither grant and lists the pages they may open — no placeholder figures (025 FR-005)', async () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: clerk });
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Aya Clerk/ })).toBeInTheDocument();
    const links = screen.getByRole('region', { name: t('dashboard.welcome.quick_links') });
    expect(within(links).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/patients', '/admin/clinical-content']);
    for (const label of ["Today's Appointments", 'New Patients', 'Checked-in', "Today's Revenue"]) expect(screen.queryByText(label)).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
    expect(reportsApi.dashboard).not.toHaveBeenCalled();
  });

  it('keeps shared clinical reference access available when a role has no other pages', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: { ...clerk, permissions: ['clinical_catalog:read'], scopes: {} } });
    expect(screen.getByRole('link', { name: t('nav.manage_clinical_options') })).toHaveAttribute('href', '/admin/clinical-content');
    expect(screen.queryByText(t('dashboard.welcome.nothing'))).toBeNull();
  });

  it('opens a quick link in one click', async () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: clerk, extraRoutes: <Route path="/patients" element={<p>Patients page</p>} /> });
    await userEvent.click(screen.getByRole('link', { name: t('common.patients') }));
    await flushRouteCommit(() => screen.queryByText('Patients page') !== null);
    expect(await screen.findByText('Patients page')).toBeInTheDocument();
  });

  it('gives the accountant the finance dashboard', async () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: accountantUser });
    expect(screen.getByTestId('finance-dashboard')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: t('dashboard.finance.figures') })).toBeInTheDocument();
  });

  it('offers New patient to users who may register patients (014 S002-3)', async () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: { ...receptionistUser, permissions: [...receptionistUser.permissions, 'patients:create'] }, extraRoutes: <Route path="/patients/new" element={<p>Register page</p>} /> });
    await userEvent.click(screen.getByRole('button', { name: 'New patient' }));
    await flushRouteCommit(() => screen.queryByText('Register page') !== null);
    expect(await screen.findByText('Register page')).toBeInTheDocument();
  });

  it('offers New patient on the welcome page too', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: { ...clerk, permissions: [...clerk.permissions, 'patients:create'] } });
    expect(screen.getByRole('button', { name: 'New patient' })).toBeInTheDocument();
  });

  it('hides New patient from a doctor', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: doctorUser });
    expect(screen.queryByRole('button', { name: 'New patient' })).toBeNull();
  });

  it('places My income beside today’s date under the greeting and opens the income page', async () => {
    renderPage(<Dashboard />, {
      route: '/dashboard', path: '/dashboard', user: { ...doctorUser, permissions: [...doctorUser.permissions, 'income:read'], scopes: { ...doctorUser.scopes, 'income:read': 'own' } },
      extraRoutes: <Route path="/billing/income" element={<p>My income page</p>} />,
    });
    const dashboard = screen.getByTestId('clinic-dashboard');
    const income = within(dashboard).getByRole('button', { name: t('income.my_income') });
    expect(dashboard.querySelector('time')?.parentElement).toContainElement(income);
    await userEvent.click(income);
    await flushRouteCommit(() => screen.queryByText('My income page') !== null);
    expect(await screen.findByText('My income page')).toBeInTheDocument();
  });
});
