import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import Dashboard from '../../pages/Dashboard';
import * as appointmentsApi from '../../api/appointments';
import * as reportsApi from '../../api/reports';
import { renderPage } from '../render';
import { adminUser, receptionistUser } from '../mocks/api';
import { localToday } from '../../utils/date';
import { dashboardAnswer, overviewAnswer } from '../components/reports/fixtures';
import { accountantUser, ownerWithReports } from '../components/reports/users';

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
vi.mock('../../api/insurance-companies', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/insurance-companies')>()), list: vi.fn(async () => []) }));
vi.mock('../../api/waitlist', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/waitlist')>()), list: vi.fn(async () => []) }));

beforeEach(() => {
  vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({ date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [] });
  vi.mocked(appointmentsApi.todayStats).mockReset().mockResolvedValue({ booked: 0, awaiting_payment: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0 });
  vi.mocked(reportsApi.dashboard).mockReset().mockResolvedValue(dashboardAnswer());
});

/** A custom role without either grant. */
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

/**
 * 021 research R37, 025 research R11 (MVP v1.20 §15 rule 2, D5): appointment readers get the clinic dashboard, Reports
 * Read holders without Appointments Read the finance dashboard, everyone else a greeting with their quick links.
 */
describe('<Dashboard> permission switch', () => {
  it.each([
    ['owner', ownerWithReports],
    ['receptionist', receptionistUser],
  ])('shows the clinic dashboard to a user who reads appointments (%s)', (_role, user) => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user });
    expect(screen.getByTestId('clinic-dashboard')).toBeInTheDocument();
    expect(screen.queryByTestId('finance-dashboard')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: new RegExp(`Welcome back, ${user.first_name}`) })).toBeInTheDocument();
  });

  it('shows the finance dashboard to the accountant (Reports Read without Appointments Read)', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: accountantUser });
    expect(screen.getByTestId('finance-dashboard')).toBeInTheDocument();
    expect(screen.queryByTestId('clinic-dashboard')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Amr Accounts/ })).toBeInTheDocument();
  });

  it('greets a custom role without either grant, with no figures', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: clerk });
    expect(screen.getByTestId('welcome-dashboard')).toBeInTheDocument();
    expect(screen.queryByTestId('clinic-dashboard')).toBeNull();
    expect(screen.queryByTestId('finance-dashboard')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Aya Clerk/ })).toBeInTheDocument();
    expect(screen.queryByText("Today's Appointments")).toBeNull();
  });
});
