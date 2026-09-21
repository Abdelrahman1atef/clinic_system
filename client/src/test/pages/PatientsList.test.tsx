import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PatientsList from '../../pages/PatientsList';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';

vi.mock('../../api/patients');

const sara: patientsApi.Patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' };

describe('<PatientsList>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.list).mockReset();
    vi.mocked(patientsApi.search).mockReset();
  });

  it('lists patients for the current branch', async () => {
    vi.mocked(patientsApi.list).mockResolvedValue([sara]);
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText('P-00001')).toBeInTheDocument();
    expect(patientsApi.list).toHaveBeenCalledWith({ branch_id: 'br1' });
  });

  it('shows the empty state', async () => {
    vi.mocked(patientsApi.list).mockResolvedValue([]);
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText('No patients found')).toBeInTheDocument();
  });

  it('searches through the design-system Input', async () => {
    vi.mocked(patientsApi.list).mockResolvedValue([]);
    vi.mocked(patientsApi.search).mockResolvedValue([sara]);
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('No patients found');
    await userEvent.type(screen.getByRole('searchbox'), 'sara');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(patientsApi.search).toHaveBeenCalledWith('sara', 'br1'));
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
  });

  it('offers "Add patient" only with patients:create', async () => {
    vi.mocked(patientsApi.list).mockResolvedValue([sara]);
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByRole('link', { name: /Add Patient/i })).toBeInTheDocument();
  });

  it('hides "Add patient" for a doctor', async () => {
    vi.mocked(patientsApi.list).mockResolvedValue([sara]);
    renderPage(<PatientsList />, { route: '/patients', path: '/patients', user: doctorUser });
    await screen.findByText('P-00001');
    expect(screen.queryByRole('link', { name: /Add Patient/i })).toBeNull();
  });
});
