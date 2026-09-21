import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import PatientProfile from '../../pages/PatientProfile';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/patients');

describe('<PatientProfile>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.get).mockReset();
  });

  it('renders demographics, tags and recent appointments', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({
      id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active',
      tags: ['VIP'],
      appointments: [{ id: 'a1', date: '2026-09-20', start_time: '09:00', end_time: '09:30', type: 'follow_up', status: 'scheduled' }],
    });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
    expect(screen.getByText('VIP')).toBeInTheDocument();
    expect(screen.getByText('FOLLOW UP')).toBeInTheDocument();
    expect(screen.getByText('09:00 - 09:30')).toBeInTheDocument();
  });

  it('shows the not-found message for a 404', async () => {
    vi.mocked(patientsApi.get).mockRejectedValue(makeApiError(404, 'Patient not found'));
    renderPage(<PatientProfile />, { route: '/patients/missing', path: '/patients/:id' });
    expect(await screen.findByText('Patient not found')).toBeInTheDocument();
  });
});
