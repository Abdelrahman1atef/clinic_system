import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Dashboard from '../../pages/Dashboard';
import * as appointmentsApi from '../../api/appointments';
import { renderPage } from '../render';
import { adminUser, doctorUser, receptionistUser } from '../mocks/api';
import { localToday } from '../../utils/date';

vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, today: vi.fn(), todayStats: vi.fn() };
});

/** 021 US16: the old dashboard stays for users without appointment access (an accountant). */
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

describe('<Dashboard>', () => {
  beforeEach(() => {
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({ date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [] });
    vi.mocked(appointmentsApi.todayStats).mockReset().mockResolvedValue({ booked: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0 });
  });

  it('greets the user and shows the four stat cards', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: accountant });
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Aya Accounts/ })).toBeInTheDocument();
    for (const label of ["Today's Appointments", 'New Patients', 'Checked-in', "Today's Revenue"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText('0')).toHaveLength(4);
  });

  it('offers New patient to users who may register patients (014 S002-3)', async () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: { ...receptionistUser, permissions: [...receptionistUser.permissions, 'patients:create'] }, extraRoutes: <Route path="/patients/new" element={<p>Register page</p>} /> });
    await userEvent.click(screen.getByRole('button', { name: 'New patient' }));
    expect(await screen.findByText('Register page')).toBeInTheDocument();
  });

  it('hides New patient from a doctor', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard', user: doctorUser });
    expect(screen.queryByRole('button', { name: 'New patient' })).toBeNull();
  });
});
