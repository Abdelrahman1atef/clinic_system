import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as coverageApi from '../../api/coverage';
import * as perioApi from '../../api/perio';
import * as documentsApi from '../../api/documents';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as catalogApi from '../../api/clinical-catalog';
import * as servicesApi from '../../api/services';
import * as providersApi from '../../api/providers';
import { intakeApi } from '../../api/intake';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/dental');
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, create: vi.fn(), list: vi.fn() };
});
vi.mock('../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn() };
});
vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, create: vi.fn(), listForPatient: vi.fn(), addPhase: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, get: vi.fn(), list: vi.fn(), update: vi.fn(), updateFollowUp: vi.fn(), complete: vi.fn(), cancel: vi.fn(), reopen: vi.fn(), findingSuggestions: vi.fn(async () => []) };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, appointments: vi.fn(), get: vi.fn() };
});
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn() }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', start_time: '2026-10-04T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: null, clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  counts: { prescriptions: 0, chart_work: 0 },
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: '1990-02-01', gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: { id: 'a1', appointment_number: 'APT-00009', status: 'in_progress', date: '2026-10-04', start_time: '09:00' },
  diagnoses: [],
  procedures: [],
  ...over,
});

const completed = (over: Partial<encountersApi.EncounterDetail> = {}) =>
  detail({ status: 'completed', end_time: '2026-10-04T09:40:00.000Z', ...over });

const appointment = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00009', date: '2026-10-04T00:00:00.000Z',
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'in_progress', priority: 'normal', chief_complaint: null, notes: null, check_in_time: null,
  check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '', updated_at: '',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null, service: null,
  ...over,
});

/** The doctor with the chart, the plans and periodontal charting (the visit page's own steps). */
const full = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read', 'dental_chart:write', 'treatment_plans:read', 'treatment_plans:write'] };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderVisit = () =>
  renderPage(<main id="app-main"><Encounter /></main>, {
    route: '/encounters/e1',
    path: '/encounters/:id',
    user: full,
    extraRoutes: (
      <>
        <Route path="/encounters" element={<Where />} />
        <Route path="/patients/:id" element={<Where />} />
        <Route path="/patients/:patientId/perio/:examId" element={<Where />} />
        <Route path="/appointments" element={<Where />} />
        <Route path="/today" element={<Where />} />
      </>
    ),
  });

const step = (id: string) => within(document.getElementById(`step-${id}`) as HTMLElement);

/** The server's refusal of an empty close: a field error on `reason`, carrying the key it has always carried. */
const emptyRefusal = () =>
  new ApiError(400, 'Validation failed', { reason: 'This visit has nothing recorded. Give a reason to close it, or record the visit first' });

describe('<Encounter> — #538: a visit with nothing recorded closes with a reason', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    sessionStorage.clear();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(encountersApi.update).mockReset();
    vi.mocked(encountersApi.updateFollowUp).mockReset();
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(encountersApi.reopen).mockReset();
    vi.mocked(appointmentsApi.get).mockReset().mockResolvedValue(appointment());
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue({ id: 'p1', photo_url: null } as never);
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(null);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
  });
  afterEach(() => sessionStorage.clear());

  it('asks for the reason on the refusal, then closes the visit with it', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete)
      .mockRejectedValueOnce(emptyRefusal())
      .mockResolvedValueOnce(completed({ closed_empty_reason: 'Came to collect a report', closed_empty_at: '2026-10-04T09:40:00.000Z' }));
    renderVisit();
    await screen.findByText('Visit ENC-00001');

    await user.click(step('summary').getByRole('button', { name: 'Close visit' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));

    // The dialog stayed open and now asks why - the visit is not closed by the refusal.
    const reason = await screen.findByLabelText(/Why is it being closed with nothing recorded/);
    expect(encountersApi.complete).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();

    await user.type(reason, 'Came to collect a report');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.complete).toHaveBeenLastCalledWith('e1', 'Came to collect a report'));

    // The closed visit carries the marker.
    expect(await screen.findByText('Closed with nothing recorded')).toBeInTheDocument();
  });

  it('closes a visit with work without asking anything', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ chief_complaint: 'Toothache' }));
    vi.mocked(encountersApi.complete).mockResolvedValue(completed({ chief_complaint: 'Toothache' }));
    renderVisit();
    await screen.findByText('Visit ENC-00001');

    await user.click(step('summary').getByRole('button', { name: 'Close visit' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e1'));
    expect(screen.queryByLabelText(/Why is it being closed with nothing recorded/)).toBeNull();
    expect(screen.queryByText('Closed with nothing recorded')).toBeNull();
  });
});
