import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PatientProfile from '../../pages/PatientProfile';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/patients');

const BASE_PATIENT: patientsApi.Patient = {
  id: 'p1',
  patient_number: 'P-00001',
  first_name: 'Sara',
  last_name: 'Ali',
  phone: '+966500000001',
  status: 'active',
  tags: ['VIP'],
};

const BASE_TIMELINE: patientsApi.Timeline = {
  items: [
    { id: 'a1', type: 'appointment', date: '2026-09-20T09:00:00.000Z', title_key: 'timeline.appointment', title_params: { number: 'APT-1', time: '09:00', type: 'follow_up' }, status: 'scheduled' },
  ],
  total: 1,
  types: ['appointment', 'audit'],
};

const BASE_BALANCE: patientsApi.Balance = { total_billed: 0, total_paid: 0, outstanding: 0, currency: null, pending_module: 'billing' };

describe('<PatientProfile>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.get).mockReset();
    vi.mocked(patientsApi.timeline).mockReset();
    vi.mocked(patientsApi.balance).mockReset();
    vi.mocked(patientsApi.timeline).mockResolvedValue(BASE_TIMELINE);
    vi.mocked(patientsApi.balance).mockResolvedValue(BASE_BALANCE);
  });

  it('renders demographics, tags and the timeline', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
    expect(screen.getByText('VIP')).toBeInTheDocument();
    expect(await screen.findByText('Appointment APT-1 at 09:00 (follow_up)')).toBeInTheDocument();
  });

  it('shows the not-found message for a 404', async () => {
    vi.mocked(patientsApi.get).mockRejectedValue(makeApiError(404, 'Patient not found'));
    renderPage(<PatientProfile />, { route: '/patients/missing', path: '/patients/:id' });
    expect(await screen.findByText('Patient not found')).toBeInTheDocument();
  });

  it('shows alerts for allergies, chronic conditions and repeat no-shows', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({
      ...BASE_PATIENT,
      allergies: ['Penicillin'],
      chronic_conditions: ['Diabetes'],
      no_show_flag: true,
    });
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    expect(await screen.findByText(/Penicillin/)).toBeInTheDocument();
    expect(screen.getByText(/Diabetes/)).toBeInTheDocument();
    expect(screen.getByText(/repeated no-shows/i)).toBeInTheDocument();
  });

  it('re-fetches the timeline filtered by type', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id' });
    await screen.findByText('Sara Ali');
    const select = await screen.findByLabelText('Filter by type');
    await userEvent.selectOptions(select, 'appointment');
    expect(patientsApi.timeline).toHaveBeenCalledWith('p1', { types: ['appointment'] });
  });
});
