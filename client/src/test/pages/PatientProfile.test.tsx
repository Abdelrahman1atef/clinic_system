import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PatientProfile from '../../pages/PatientProfile';
import * as patientsApi from '../../api/patients';
import * as dentalApi from '../../api/dental';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { makeApiError, adminUser } from '../mocks/api';

vi.mock('../../api/patients');
vi.mock('../../api/dental');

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
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.initChart).mockReset();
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

  it('shows the dental chart empty state with an Initialise chart button for a writer', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    const writer = { ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] };
    renderPage(<ToastProvider><PatientProfile /></ToastProvider>, { route: '/patients/p1', path: '/patients/:id', user: writer });
    expect(await screen.findByText('No dental chart yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Initialise chart' })).toBeInTheDocument();
  });

  it('hides the dental section entirely for a receptionist without dental_chart:read', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    const receptionist = { ...adminUser, roles: ['receptionist'], permissions: ['patients:read', 'appointments:read'] };
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: receptionist });
    await screen.findByText('Sara Ali');
    expect(screen.queryByText('Dental Chart')).not.toBeInTheDocument();
    expect(dentalApi.getChart).not.toHaveBeenCalled();
  });

  const toothWithCondition: dentalApi.Tooth = {
    id: 't14', dental_chart_id: 'chart1', tooth_number: 14, status: 'present', notes: null, dentition: 'permanent', type: 'molar',
    universal_label: '14', fdi: 26, valid_surfaces: ['M', 'D', 'B', 'L', 'O'], procedures: [], procedure_count: 0,
    conditions: [{
      id: 'c1', tooth_record_id: 't14', encounter_id: null, condition: 'caries', surfaces: ['M', 'O'], severity: 'moderate',
      description: null, status: 'active', diagnosed_at: '2026-09-23T10:00:00.000Z', resolved_at: null, encounter: null,
    }],
  };

  const openToothPanel = async (user: typeof adminUser) => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue([toothWithCondition]);
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    renderPage(<ToastProvider><PatientProfile /></ToastProvider>, { route: '/patients/p1', path: '/patients/:id', user });
    await userEvent.click(await screen.findByRole('button', { name: /^Tooth 14,/ }));
    await screen.findByText('Caries (M, O)');
  };

  it('offers Edit on each condition to a writer and opens the edit dialog', async () => {
    await openToothPanel({ ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('Edit condition')).toBeInTheDocument();
  });

  it('does not offer Edit to a reader', async () => {
    await openToothPanel({ ...adminUser, roles: ['assistant'], permissions: ['patients:read', 'dental_chart:read'] });
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('shows a read-only notice with no edit controls for a reader without dental_chart:write', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue([]);
    const reader = { ...adminUser, roles: ['assistant'], permissions: ['patients:read', 'dental_chart:read'] };
    renderPage(<ToastProvider><PatientProfile /></ToastProvider>, { route: '/patients/p1', path: '/patients/:id', user: reader });
    expect(await screen.findByText('You have read-only access to this dental chart.')).toBeInTheDocument();
  });

  it('shows the "New treatment plan" quick action only to a treatment_plans writer', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    const writer = { ...adminUser, permissions: [...adminUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: writer });
    expect(await screen.findByText('New treatment plan')).toBeInTheDocument();
  });

  it('hides the "New treatment plan" quick action without treatment_plans:write', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue(BASE_PATIENT);
    renderPage(<PatientProfile />, { route: '/patients/p1', path: '/patients/:id', user: adminUser });
    await screen.findByText('Sara Ali');
    expect(screen.queryByText('New treatment plan')).not.toBeInTheDocument();
  });
});
