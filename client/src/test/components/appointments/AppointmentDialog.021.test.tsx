import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { AppointmentDialog } from '../../../components/appointments/AppointmentDialog';
import Appointments from '../../../pages/Appointments';
import * as appointmentsApi from '../../../api/appointments';
import * as providersApi from '../../../api/providers';
import * as branchesApi from '../../../api/branches';
import * as patientsApi from '../../../api/patients';
import * as encountersApi from '../../../api/encounters';
import { intakeApi } from '../../../api/intake';
import { renderPage } from '../../render';
import { adminUser, makeApiError, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return {
    ...actual, list: vi.fn(), calendar: vi.fn(), slots: vi.fn(), get: vi.fn(), book: vi.fn(), update: vi.fn(), cancel: vi.fn(), checkIn: vi.fn(), start: vi.fn(),
    complete: vi.fn(), noShow: vi.fn(), reschedule: vi.fn(), nextAvailable: vi.fn(), today: vi.fn(), visitCategory: vi.fn(),
  };
});
vi.mock('../../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/providers')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../../api/branches');
vi.mock('../../../api/patients');
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/treatment-plans')>()),
  listForPatient: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
}));
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, create: vi.fn() };
});
vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});
// Audit A2-2: the booking dialog lists the branch's services (its Service select).
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});

const appt = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00009', date: `${localToday()}T00:00:00.000Z`,
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'in_progress', priority: 'normal', chief_complaint: null, notes: null, check_in_time: null,
  check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '', updated_at: '2026-09-22T10:00:00.000Z',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null, service: null,
  ...over,
});

const Where = () => {
  const location = useLocation();
  return (
    <div>
      <p>target {location.pathname}{location.search}</p>
      <pre data-testid="state">{JSON.stringify(location.state)}</pre>
    </div>
  );
};

const renderDialog = (appointment: appointmentsApi.Appointment, user: typeof adminUser = adminUser, onChanged = vi.fn()) =>
  renderPage(<AppointmentDialog appointment={appointment} onClose={vi.fn()} onChanged={onChanged} />, {
    route: '/patients/p1',
    path: '/patients/:id',
    user,
    extraRoutes: (
      <>
        <Route path="/encounters/:id" element={<Where />} />
        <Route path="/appointments" element={<Where />} />
      </>
    ),
  });

/** 021 US3 (FR-016, FR-021, FR-023; MVP v1.16 §8 rules 14, 16, 17; ui §6): the appointment dialog and the visit cycle. */
describe('<AppointmentDialog> (021)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
    vi.mocked(appointmentsApi.complete).mockReset();
    vi.mocked(appointmentsApi.update).mockReset();
    vi.mocked(appointmentsApi.nextAvailable).mockReset();
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'follow_up', anchor: { appointment_id: 'e1', date: localToday() }, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 });
  });

  it('shows the visit with its status and *Open visit*', async () => {
    renderDialog(appt({ encounter: { id: 'e7', encounter_number: 'ENC-00007', status: 'in_progress', start_time: '2026-10-01T09:05:00.000Z' } }));
    expect(await screen.findByText('Visit ENC-00007 · In progress')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open visit' }));
    expect(await screen.findByText('target /encounters/e7')).toBeInTheDocument();
  });

  // Smoke walk 1 D3: an open visit is opened, never "started" again — and the way back is kept.
  it('offers a provider only *Open visit* while the appointment\'s visit is open', async () => {
    renderDialog(appt({ encounter: { id: 'e7', encounter_number: 'ENC-00007', status: 'in_progress', start_time: '2026-10-01T09:05:00.000Z' } }));
    await screen.findByText('Visit ENC-00007 · In progress');
    expect(screen.getAllByRole('button', { name: 'Open visit' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Start visit' })).toBeNull();
  });

  it('offers *Open visit* (051: was Start visit) on a checked-in appointment without a visit, carrying the caller\'s way back', async () => {
    vi.mocked(encountersApi.create).mockReset().mockResolvedValue({ id: 'e9' } as encountersApi.EncounterDetail);
    const onClose = vi.fn();
    renderPage(<AppointmentDialog appointment={appt({ status: 'checked_in', encounter: null })} from="today" onClose={onClose} onChanged={vi.fn()} />, {
      route: '/today',
      path: '/today',
      extraRoutes: <Route path="/encounters/:id" element={<Where />} />,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Open visit' }));
    expect(await screen.findByText('target /encounters/e9?from=today')).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it('opened on the visit page, *Open visit* keeps the page\'s `from` and closes the dialog', async () => {
    const onClose = vi.fn();
    const VisitPage = () => (
      <>
        <AppointmentDialog
          appointment={appt({ encounter: { id: 'e7', encounter_number: 'ENC-00007', status: 'in_progress', start_time: '2026-10-01T09:05:00.000Z' } })}
          onClose={onClose}
          onChanged={vi.fn()}
        />
        <Where />
      </>
    );
    renderPage(<VisitPage />, { route: '/encounters/e7?from=today', path: '/encounters/:id' });
    await userEvent.click(await screen.findByRole('button', { name: 'Open visit' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByText('target /encounters/e7?from=today')).toBeInTheDocument();
  });

  it('shows no visit line when there is no visit or the caller may not read visits', async () => {
    renderDialog(appt({ status: 'checked_in', encounter: null }));
    await screen.findByRole('dialog');
    expect(screen.queryByText(/^Visit ENC/)).toBeNull();
    // 051 (§8 rule 27): one *Open visit* starts the visit too, so a checked-in arrival offers exactly one — the action, no visit line.
    expect(screen.getAllByRole('button', { name: 'Open visit' })).toHaveLength(1);
  });

  it('refuses *Complete* while the visit is open, with the reason and a link to the visit', async () => {
    vi.mocked(appointmentsApi.complete).mockRejectedValue(
      makeApiError(409, 'Visit ENC-00007 is still in progress — the appointment completes when the visit is completed', {}, { encounter_id: 'e7' })
    );
    const onChanged = vi.fn();
    renderDialog(appt(), adminUser, onChanged);
    await userEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Visit ENC-00007 is still in progress');
    expect(onChanged).not.toHaveBeenCalled();
    await userEvent.click(within(alert).getByRole('button', { name: 'Open visit' }));
    expect(await screen.findByText('target /encounters/e7')).toBeInTheDocument();
  });

  it('keeps the refusal without a link for a caller who cannot read visits', async () => {
    vi.mocked(appointmentsApi.complete).mockRejectedValue(makeApiError(409, 'Visit ENC-00007 is still in progress', {}, { encounter_id: 'e7' }));
    const desk = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'appointments:update'] };
    renderDialog(appt(), desk);
    await userEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Visit ENC-00007 is still in progress');
    expect(within(alert).queryByRole('button', { name: 'Open visit' })).toBeNull();
  });

  it('*Rebook* on a past no-show opens the booking pre-filled at the next available time', async () => {
    const next = addDays(localToday(), 3);
    vi.mocked(appointmentsApi.nextAvailable).mockResolvedValue({ date: next, start_time: '10:30', end_time: '11:15', duration: 45 });
    const past = appt({
      status: 'no_show', date: `${addDays(localToday(), -7)}T00:00:00.000Z`, type: 'follow_up', duration: 45, service_id: 's1', notes: 'Bring X-rays',
      service: { id: 's1', name: 'Scaling', duration: 45 },
    });
    renderDialog(past);
    await userEvent.click(await screen.findByRole('button', { name: 'Re-book' }));
    expect(appointmentsApi.nextAvailable).toHaveBeenCalledWith({ provider_id: 'u2', duration: 45, service_id: 's1' });
    expect(await screen.findByText('target /appointments')).toBeInTheDocument();
    const state = JSON.parse(screen.getByTestId('state').textContent as string);
    expect(state).toMatchObject({
      bookPatient: { id: 'p1', first_name: 'Sara' }, providerId: 'u2', serviceId: 's1', serviceName: 'Scaling', duration: 45, type: 'follow_up', notes: 'Bring X-rays',
      rebookedFrom: { id: 'a1', number: 'APT-00009' }, date: next, startTime: '10:30',
    });
    expect(appointmentsApi.update).not.toHaveBeenCalled();
  });

  it('re-books a future cancelled appointment in place, as before', async () => {
    vi.mocked(appointmentsApi.update).mockResolvedValue(appt({ status: 'scheduled' }));
    const onChanged = vi.fn();
    renderDialog(appt({ status: 'cancelled', date: `${addDays(localToday(), 5)}T00:00:00.000Z` }), adminUser, onChanged);
    await userEvent.click(await screen.findByRole('button', { name: 'Re-book' }));
    expect(appointmentsApi.update).toHaveBeenCalledWith('a1', { status: 'scheduled', expected_updated_at: '2026-09-22T10:00:00.000Z' });
    expect(appointmentsApi.nextAvailable).not.toHaveBeenCalled();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe('booking a rebook request (021 T052)', () => {
  const drA: providersApi.Provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@c.com', specialty: null, branch_id: 'br1' };

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([drA]);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue([]);
    vi.mocked(branchesApi.listWorkingHours).mockReset().mockResolvedValue([]);
    vi.mocked(appointmentsApi.calendar).mockReset().mockResolvedValue({
      view: 'day', from: localToday(), to: localToday(), days: [localToday()], group_by: 'provider', total: 0, groups: [], availability: [],
    });
    vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: '', provider_id: 'u2', duration: 45, step: 15, holiday: false, slots: [{ start_time: '10:30', end_time: '11:15' }] });
    vi.mocked(appointmentsApi.book).mockReset();
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 50 });
  });

  it('opens the booking with patient, provider, service, duration, type and time, notes "Rebooking", and books the link', async () => {
    const next = addDays(localToday(), 3);
    vi.mocked(appointmentsApi.book).mockResolvedValue(appt({ id: 'a2', appointment_number: 'APT-00010', status: 'scheduled' }));
    const patient = appt().patient as unknown as patientsApi.Patient;
    renderPage(<Appointments />, {
      route: '/appointments',
      path: '/appointments',
      state: {
        bookPatient: patient, providerId: 'u2', serviceId: 's1', serviceName: 'Scaling', duration: 45, type: 'follow_up', notes: 'Bring X-rays',
        rebookedFrom: { id: 'a1', number: 'APT-00009' }, date: next, startTime: '10:30',
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Book an appointment' });
    expect(within(dialog).getByText('Rebooking APT-00009')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Type' })).toHaveValue('follow_up');
    expect(within(dialog).getByLabelText(/^Date/)).toHaveValue(next);
    // Audit A2-2: the carried-over service (not in the branch's list here) and length show in their selects.
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Service' })).toHaveDisplayValue('Scaling'));
    expect(within(dialog).getByRole('combobox', { name: 'Duration' })).toHaveDisplayValue('45 minutes');
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenCalledWith({ provider_id: 'u2', date: next, duration: 45, service_id: 's1' }));
    expect(await within(dialog).findByRole('radio', { name: '10:30' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Book appointment' }));
    await waitFor(() =>
      expect(appointmentsApi.book).toHaveBeenCalledWith(
        expect.objectContaining({ patient_id: 'p1', provider_id: 'u2', date: next, start_time: '10:30', service_id: 's1', duration: 45, type: 'follow_up', notes: 'Bring X-rays', rebooked_from: 'a1' })
      )
    );
  });
});
