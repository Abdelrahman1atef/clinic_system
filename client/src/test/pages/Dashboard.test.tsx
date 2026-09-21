import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import Dashboard from '../../pages/Dashboard';
import { renderPage } from '../render';

describe('<Dashboard>', () => {
  it('greets the user and shows the four stat cards', () => {
    renderPage(<Dashboard />, { route: '/dashboard', path: '/dashboard' });
    expect(screen.getByRole('heading', { level: 1, name: /Welcome back, Admin User/ })).toBeInTheDocument();
    for (const label of ["Today's Appointments", 'New Patients', 'Checked-in', "Today's Revenue"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText('0')).toHaveLength(4);
  });
});
