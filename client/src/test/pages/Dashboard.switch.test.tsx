import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import Dashboard from '../../pages/Dashboard';
import * as appointmentsApi from '../../api/appointments';
import { renderPage } from '../render';
import { adminUser, receptionistUser } from '../mocks/api';
import { localToday } from '../../utils/date';

vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn(), todayStats: vi.fn() };
});

beforeEach(() => {
  vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({ date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [] });
  vi.mocked(appointmentsApi.todayStats).mockReset().mockResolvedValue({ booked: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0 });
});

const accountant = {
  ...adminUser,
  id: 'u9',
  first_name: 'Aya',
  last_name: 'Accounts',
  roles: ['accountant'],
  is_provider: false,
  permissions: ['patients:read', 'services:read'],
  scopes: { 'patients:read': 'all', 'services:read': 'all' } as Record<string, string> | undefined,
};

/** 021 research R37: appointment readers get the clinic dashboard, everyone else keeps the page they had. */
describe('<Dashboard> permission switch', () => {
  it.each([
    ['owner', adminUser],
    ['receptionist', receptionistUser],
  ])('shows the clinic dashboard to a user who reads appointments (%s)', (_role, user) => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user });
    expect(screen.getByTestId('clinic-dashboard')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: new RegExp(`Welcome back, ${user.first_name}`) })).toBeInTheDocument();
  });

  it('keeps the existing page for a user without appointments:read', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: accountant });
    expect(screen.queryByTestId('clinic-dashboard')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Aya Accounts/ })).toBeInTheDocument();
    expect(screen.getByText("Today's Appointments")).toBeInTheDocument();
  });
});
