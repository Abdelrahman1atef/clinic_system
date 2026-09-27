import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Dashboard from '../../pages/Dashboard';
import { renderPage } from '../render';
import { doctorUser, receptionistUser } from '../mocks/api';

describe('<Dashboard>', () => {
  it('greets the user and shows the four stat cards', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard' });
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Admin User/ })).toBeInTheDocument();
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
