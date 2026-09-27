import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Appointments from '../../pages/Appointments';
import * as appointmentsApi from '../../api/appointments';
import * as providersApi from '../../api/providers';
import * as branchesApi from '../../api/branches';
import * as patientsApi from '../../api/patients';
import * as waitlistApi from '../../api/waitlist';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { localToday } from '../../utils/date';
import { adminUser, doctorUser, makeApiError, ownerNonProvider } from '../mocks/api';
import * as usersApi from '../../api/users';
import { flushPreferences } from '../../preferences/store';
import * as encountersApi from '../../api/encounters';
import { Route } from 'react-router-dom';
import { switchLanguage } from '../setup';

// Keep the real constants/helpers, mock only the network functions.
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, list: vi.fn(), calendar: vi.fn(), slots: vi.fn(), get: vi.fn(), book: vi.fn(), update: vi.fn(), cancel: vi.fn(), checkIn: vi.fn(), start: vi.fn(), complete: vi.fn(), noShow: vi.fn(), reschedule: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn(), getSchedule: vi.fn(), setSchedule: vi.fn() };
});
vi.mock('../../api/branches');
vi.mock('../../api/waitlist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/waitlist')>();
  return { ...actual, add: vi.fn() };
});
vi.mock('../../api/patients');
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, create: vi.fn() };
});

const drA: providersApi.Provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: 'الطبيبة', email: 'd@c.com', specialty: 'Dentistry', branch_id: 'br1' };
const drB: providersApi.Provider = { ...drA, id: 'u3', first_name: 'Omar', last_name: 'Ortho', first_name_ar: null, last_name_ar: null };
const hours: branchesApi.WorkingHours[] = [{ id: 'h1', branch_id: 'br1', day_of_week: 0, start_time: '09:00', end_time: '13:00', is_open: true, break_start: null, break_end: null }];
const rooms: branchesApi.Room[] = [{ id: 'r1', branch_id: 'br1', name: 'Chair 1', code: 'C1', type: 'exam', capacity: 1, status: 'active', notes: null }];

const appt = (over: Partial<appointmentsApi.Appointment>): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00001', date: '2026-10-04T00:00:00.000Z',
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'scheduled', priority: 'normal', chief_complaint: 'Toothache', notes: null, check_in_time: null,
  check_out_time: null, cancellation_reason: null, source: 'walk_in', rescheduled_from: null, created_at: '', updated_at: '2026-09-22T10:00:00.000Z',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: 'الطبيبة', specialty: 'Dentistry' },
  room: null, service: null, ...over,
});
const a1 = appt({});
const a2 = appt({ id: 'a2', appointment_number: 'APT-00002', provider_id: 'u3', start_time: '10:00', end_time: '10:30', status: 'confirmed', provider: { id: 'u3', first_name: 'Omar', last_name: 'Ortho', first_name_ar: null, last_name_ar: null, specialty: null }, patient: { ...a1.patient, id: 'p2', first_name: 'Bilal', last_name: 'Hasan', no_show_count: 3, no_show_flag: true } });

const dayData: appointmentsApi.CalendarData = {
  view: 'day', from: '2026-10-04', to: '2026-10-04', days: ['2026-10-04'], group_by: 'provider', total: 2,
  groups: [{ key: 'u2', label: 'Dina Doctor', items: [a1] }, { key: 'u3', label: 'Omar Ortho', items: [a2] }],
};

const renderAppointments = (user?: typeof doctorUser) =>
  renderPage(<ToastProvider><Appointments /></ToastProvider>, { route: '/appointments', path: '/appointments', ...(user ? { user } : {}) });

describe('<Appointments>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([drA, drB]);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue(rooms);
    vi.mocked(branchesApi.listWorkingHours).mockReset().mockResolvedValue(hours);
    vi.mocked(appointmentsApi.calendar).mockReset().mockResolvedValue(dayData);
    vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: '2026-10-04', provider_id: 'u2', duration: 30, step: 30, holiday: false, slots: [{ start_time: '11:00', end_time: '11:30' }, { start_time: '11:30', end_time: '12:00' }] });
    vi.mocked(appointmentsApi.book).mockReset();
    vi.mocked(appointmentsApi.checkIn).mockReset();
    vi.mocked(appointmentsApi.cancel).mockReset();
    vi.mocked(appointmentsApi.update).mockReset();
    vi.mocked(patientsApi.search).mockReset();
    vi.mocked(patientsApi.appointments).mockReset();
  });

  it('renders the day grid with one column per provider, blocks by status and the no-show warning', async () => {
    renderAppointments();
    expect(await screen.findByRole('gridcell', { name: 'Dina Doctor' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Omar Ortho' })).toBeInTheDocument();
    const block = screen.getByRole('button', { name: /09:00–09:30 · Sara Ali · Scheduled/ });
    expect(block).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bilal Hasan · Confirmed/ })).toHaveTextContent('Repeated no-shows');
    expect(screen.getByText('Scheduled 1')).toBeInTheDocument();
    expect(screen.getByText('Confirmed 1')).toBeInTheDocument();
    expect(appointmentsApi.calendar).toHaveBeenCalledWith(expect.objectContaining({ view: 'day', group_by: 'provider' }));
  });

  it('switches to the week view for one provider and navigates dates', async () => {
    const weekData: appointmentsApi.CalendarData = { ...dayData, view: 'week', from: '2026-10-04', to: '2026-10-10', days: ['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10'], groups: [dayData.groups[0]] };
    vi.mocked(appointmentsApi.calendar).mockImplementation(async (q) => (q.view === 'week' ? weekData : dayData));
    renderAppointments();
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.selectOptions(screen.getByLabelText('View'), 'week');
    await waitFor(() => expect(appointmentsApi.calendar).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'week', provider_id: 'u2' })));
    expect(await screen.findAllByRole('columnheader')).toHaveLength(7);
    const before = vi.mocked(appointmentsApi.calendar).mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(vi.mocked(appointmentsApi.calendar).mock.calls.length).toBeGreaterThan(before));
    const lastDate = vi.mocked(appointmentsApi.calendar).mock.calls.at(-1)![0].date;
    expect(new Date(lastDate).getTime()).toBeGreaterThan(new Date(vi.mocked(appointmentsApi.calendar).mock.calls[0][0].date).getTime());
  });

  it('books an appointment: search patient, pick a slot, submit', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([{ id: 'p9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Said', phone: '+966500000009', status: 'active' }]);
    vi.mocked(appointmentsApi.book).mockResolvedValue(appt({ id: 'a9', appointment_number: 'APT-00009' }));
    renderAppointments();
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search patient' }), 'Nour{enter}');
    await userEvent.click(await within(dialog).findByRole('option', { name: /Nour Said/ }));
    expect(within(dialog).getByText('Nour Said')).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText(/Provider/), 'u2');
    const slot = await within(dialog).findByRole('radio', { name: '11:30' });
    await userEvent.click(slot);
    expect(slot).toHaveAttribute('aria-checked', 'true');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Type/), 'follow_up');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book appointment' }));
    await waitFor(() => expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p9', provider_id: 'u2', start_time: '11:30', type: 'follow_up' })));
    expect(await screen.findByText('Appointment APT-00009 booked')).toBeInTheDocument();
  });

  it('shows a double-booking conflict from the server inside the dialog', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([{ id: 'p9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Said', phone: '+966500000009', status: 'active' }]);
    vi.mocked(appointmentsApi.book).mockRejectedValue(makeApiError(409, 'The provider already has an appointment at this time'));
    renderAppointments();
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search patient' }), 'Nour{enter}');
    await userEvent.click(await within(dialog).findByRole('option', { name: /Nour Said/ }));
    await userEvent.click(await within(dialog).findByRole('radio', { name: '11:00' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book appointment' }));
    expect(await within(dialog).findByText('The provider already has an appointment at this time')).toBeInTheDocument();
  });

  it('opens an appointment and runs the check-in and cancel actions', async () => {
    vi.mocked(appointmentsApi.checkIn).mockResolvedValue(appt({ status: 'checked_in', check_in_time: '2026-10-04T09:01:00.000Z' }));
    renderAppointments();
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.click(screen.getByRole('button', { name: /09:00–09:30 · Sara Ali · Scheduled/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('APT-00001 · Sara Ali');
    expect(within(dialog).getByText('Toothache')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a1'));
    // 013 B009-8: a provider gets the one start-of-care action, Start visit.
    expect(await within(dialog).findByRole('button', { name: 'Start visit' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Start' })).toBeNull();
  });

  it('cancels with a reason', async () => {
    vi.mocked(appointmentsApi.cancel).mockResolvedValue(appt({ status: 'cancelled', cancellation_reason: 'Sick' }));
    renderAppointments();
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.click(screen.getByRole('button', { name: /09:00–09:30 · Sara Ali · Scheduled/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel appointment' }));
    await userEvent.type(within(dialog).getByLabelText(/Cancellation reason/), 'Sick');
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Cancel appointment' }).at(-1)!);
    await waitFor(() => expect(appointmentsApi.cancel).toHaveBeenCalledWith('a1', 'Sick'));
    expect(await within(dialog).findByText('Sick')).toBeInTheDocument();
  });

  it('locks a doctor to their own calendar and hides the provider filter (K4: every request scoped, no race)', async () => {
    renderAppointments(doctorUser);
    await waitFor(() => expect(appointmentsApi.calendar).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'u2' })));
    expect(vi.mocked(appointmentsApi.calendar).mock.calls.every(([q]) => q.provider_id === 'u2')).toBe(true);
    expect(await screen.findByRole('gridcell', { name: 'Dina Doctor' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Provider')).toBeNull();
  });

  it('renders in Arabic with Arabic patient names', async () => {
    await switchLanguage('ar');
    renderAppointments();
    expect(await screen.findByRole('heading', { level: 1, name: /المواعيد/ })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /سارة علي · مجدول/ })).toBeInTheDocument();
  });

  // ---- 013 US1 -------------------------------------------------------------------------------------
  const renderWithState = (state: unknown) =>
    renderPage(<Appointments />, { route: '/appointments', path: '/appointments', state });

  it('selects a doctor once the list arrives and loads its slots when booking from a profile (B007-1)', async () => {
    let resolve!: (p: providersApi.Provider[]) => void;
    vi.mocked(providersApi.list).mockReset().mockReturnValue(new Promise((r) => { resolve = r; }));
    renderWithState({ bookPatient: a1.patient });
    const dialog = await screen.findByRole('dialog');
    expect(appointmentsApi.slots).not.toHaveBeenCalled();
    await act(async () => resolve([drA, drB]));
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'u2' })));
    expect(within(dialog).getByLabelText(/Provider/)).toHaveValue('u2');
    await userEvent.click(await within(dialog).findByRole('radio', { name: '11:00' }));
    expect(within(dialog).getByRole('button', { name: 'Book appointment' })).toBeEnabled();
  });

  it('opens the follow-up booking on its date and doctor (B007-5)', async () => {
    renderWithState({ bookPatient: a1.patient, date: '2026-10-11', providerId: 'u3' });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(appointmentsApi.slots).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'u3', date: '2026-10-11' })));
    expect(within(dialog).getByLabelText(/^Date/)).toHaveValue('2026-10-11');
    await waitFor(() => expect(appointmentsApi.calendar).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-10-11' })));
  });

  it('offers only the actions the v1.5 state machine allows (B007-2)', async () => {
    vi.mocked(appointmentsApi.calendar).mockResolvedValue({ ...dayData, groups: [{ key: 'u2', label: 'Dina Doctor', items: [appt({ status: 'cancelled' })] }] });
    renderAppointments();
    await userEvent.click(await screen.findByRole('button', { name: /Sara Ali · Cancelled/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Check in' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Re-book' })).toBeInTheDocument();
  });

  it('opens on the local date just after midnight, not the UTC one (B007-6)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 28, 0, 30));
    try {
      renderAppointments();
      await waitFor(() => expect(appointmentsApi.calendar).toHaveBeenCalled());
      expect(vi.mocked(appointmentsApi.calendar).mock.calls[0][0].date).toBe('2026-09-28');
    } finally {
      vi.useRealTimers();
    }
  });

  // ---- 013 US5 ------------------------------------------------------------------------------------
  const checkedIn = () => ({ ...dayData, groups: [{ key: 'u2', label: 'Dina Doctor', items: [appt({ status: 'checked_in' })] }] });

  it('opens the existing visit when the appointment already has one (B009-4)', async () => {
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(checkedIn());
    vi.mocked(encountersApi.create).mockReset().mockRejectedValue(makeApiError(409, 'A visit is already open', {}, { encounter_id: 'e9' }));
    renderPage(<Appointments />, { route: '/appointments', path: '/appointments', extraRoutes: <Route path="/encounters/:id" element={<p>visit e9 page</p>} /> });
    await userEvent.click(await screen.findByRole('button', { name: /Sara Ali · Checked in/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start visit' }));
    expect(await screen.findByText('visit e9 page')).toBeInTheDocument();
  });

  it('offers no Start visit to a non-provider owner (B009-6)', async () => {
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(checkedIn());
    renderAppointments(ownerNonProvider);
    await userEvent.click(await screen.findByRole('button', { name: /Sara Ali · Checked in/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Start visit' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  // ---- 013 US6 ------------------------------------------------------------------------------------
  it('lists appointments with filters and opens one from its row (B007-3)', async () => {
    vi.mocked(appointmentsApi.list).mockReset().mockResolvedValue({ items: [a1, a2], total: 2, skip: 0, take: 20 });
    vi.mocked(patientsApi.search).mockResolvedValue([{ id: 'p9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Said', phone: '+966500000009', status: 'active' }]);
    renderAppointments();
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.selectOptions(screen.getByLabelText('View'), 'list');
    await waitFor(() => expect(appointmentsApi.list).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20, from: expect.any(String), to: expect.any(String) })));
    expect(await screen.findByText('Bilal Hasan')).toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patient' }), 'Nour{enter}');
    await userEvent.click(await screen.findByRole('option', { name: /Nour Said/ }));
    await waitFor(() => expect(appointmentsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ patient_id: 'p9', skip: 0 })));

    await userEvent.click(screen.getByRole('button', { name: 'APT-00001' }));
    expect(await screen.findByRole('dialog', { name: 'APT-00001 · Sara Ali' })).toBeInTheDocument();
  });

  it('keeps the doctor list to their own appointments, with no doctor filter (B007-3)', async () => {
    vi.mocked(appointmentsApi.list).mockReset().mockResolvedValue({ items: [a1], total: 1, skip: 0, take: 20 });
    renderAppointments(doctorUser);
    await screen.findByRole('gridcell', { name: 'Dina Doctor' });
    await userEvent.selectOptions(screen.getByLabelText('View'), 'list');
    await waitFor(() => expect(appointmentsApi.list).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'u2' })));
    expect(screen.queryByLabelText('Provider')).toBeNull();
  });

  it('opens My schedule for a provider and hides it from the front desk (B007-4)', async () => {
    vi.mocked(providersApi.getSchedule).mockReset().mockResolvedValue([]);
    renderAppointments(doctorUser);
    await userEvent.click(await screen.findByRole('button', { name: 'My schedule' }));
    await waitFor(() => expect(providersApi.getSchedule).toHaveBeenCalledWith('u2'));
    expect(await screen.findByRole('dialog', { name: /Dina Doctor/ })).toBeInTheDocument();
    cleanup();
    renderAppointments({ ...doctorUser, is_provider: false, roles: ['receptionist'] });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'My schedule' })).toBeNull();
  });

  // ---- 014 US3 (S007-1a) — presets from context -----------------------------------------------------
  const renderBooking = (state: unknown, user: typeof adminUser = adminUser) =>
    renderPage(<Appointments />, { route: '/appointments', path: '/appointments', state, user });

  it('books a returning patient as a Follow-up', async () => {
    renderBooking({ bookPatient: { ...a1.patient, last_visit_date: '2026-09-01T00:00:00.000Z' } });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText(/^Type/)).toHaveValue('follow_up'));
    expect(patientsApi.appointments).not.toHaveBeenCalled();
  });

  it('looks for a completed appointment when there is no completed visit, and keeps New otherwise', async () => {
    vi.mocked(patientsApi.appointments).mockResolvedValueOnce({ items: [{ id: 'x', date: '2026-01-01', start_time: '09:00', end_time: '09:30', type: 'new', status: 'no_show' }], total: 1, skip: 0, take: 50 } as never);
    renderBooking({ bookPatient: { ...a1.patient, last_visit_date: null } });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(patientsApi.appointments).toHaveBeenCalledWith('p1', { take: 50 }));
    expect(within(dialog).getByLabelText(/^Type/)).toHaveValue('new');
    cleanup();
    vi.mocked(patientsApi.appointments).mockResolvedValueOnce({ items: [{ id: 'y', date: '2026-01-01', start_time: '09:00', end_time: '09:30', type: 'new', status: 'completed' }], total: 1, skip: 0, take: 50 } as never);
    renderBooking({ bookPatient: { ...a1.patient, last_visit_date: null } });
    const dialog2 = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog2).getByLabelText(/^Type/)).toHaveValue('follow_up'));
  });

  it("keeps the caller's type (Book follow-up)", async () => {
    renderBooking({ bookPatient: { ...a1.patient, last_visit_date: null }, type: 'follow_up' });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Type/)).toHaveValue('follow_up');
    expect(patientsApi.appointments).not.toHaveBeenCalled();
  });

  it("starts from the user's last booking source and remembers the one used", async () => {
    vi.mocked(appointmentsApi.book).mockResolvedValue(appt({ id: 'a9', appointment_number: 'APT-00009' }));
    renderBooking({ bookPatient: { ...a1.patient, last_visit_date: '2026-09-01T00:00:00.000Z' } }, { ...adminUser, preferences: { last_booking_source: 'phone' } });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Source/)).toHaveValue('phone');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Source/), 'referral');
    await userEvent.click(await within(dialog).findByRole('radio', { name: '11:00' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book appointment' }));
    await waitFor(() => expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ source: 'referral', type: 'follow_up' })));
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ last_booking_source: 'referral' });
  });

  // ---- 014 US4 (S007-7) — no free slot → waitlist, pre-filled ---------------------------------------
  it('hands a patient with no free slot to the waitlist with doctor and date filled in', async () => {
    vi.mocked(appointmentsApi.slots).mockResolvedValue({ date: '2026-10-11', provider_id: 'u3', duration: 30, step: 30, holiday: false, slots: [] });
    vi.mocked(waitlistApi.add).mockResolvedValue({} as never);
    renderBooking({ bookPatient: { ...a1.patient, last_visit_date: null }, date: '2026-10-11', providerId: 'u3' });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('No free slots on this day');
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Add to waitlist' })[0]);
    const waitlistDialog = await screen.findByRole('dialog', { name: 'Add to waitlist' });
    expect(within(waitlistDialog).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(waitlistDialog).getByLabelText(/Provider/)).toHaveValue('u3');
    expect(within(waitlistDialog).getByLabelText(/Preferred date/)).toHaveValue('2026-10-11');
    await userEvent.click(within(waitlistDialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(waitlistApi.add).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'u3', preferred_date: '2026-10-11' })));
    expect(await screen.findByText('Added to the waitlist')).toBeInTheDocument();
  });

  it('does not offer the waitlist without appointment create access', async () => {
    vi.mocked(appointmentsApi.slots).mockResolvedValue({ date: '2026-10-11', provider_id: 'u3', duration: 30, step: 30, holiday: false, slots: [] });
    renderBooking({ bookPatient: a1.patient, date: '2026-10-11', providerId: 'u3' }, { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'appointments:create') });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('No free slots on this day');
    expect(within(dialog).queryByRole('button', { name: 'Add to waitlist' })).toBeNull();
  });

  // ---- 014 US4 (S008-5) — alerts in the appointment ----------------------------------------------------
  it("shows the patient's alerts and a profile link in the appointment", async () => {
    const flagged = { ...a1, patient: { ...a1.patient, allergies: ['Penicillin'], chronic_conditions: [], current_medications: ['Aspirin'] } };
    vi.mocked(appointmentsApi.calendar).mockResolvedValue({ ...dayData, groups: [{ key: 'u2', label: 'Dina Doctor', items: [flagged] }] });
    renderAppointments();
    await userEvent.click(await screen.findByRole('button', { name: /Sara Ali/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Penicillin')).toBeInTheDocument();
    expect(within(dialog).getByText('Aspirin')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open profile' })).toHaveAttribute('href', '/patients/p1');
  });

  // ---- 014 US5 (S007-4) — check in from the calendar block --------------------------------------------
  const todayData = (status: appointmentsApi.AppointmentStatus, providerId = 'u2') => ({
    ...dayData,
    groups: [{ key: providerId, label: 'Dina Doctor', items: [appt({ date: `${localToday()}T00:00:00.000Z`, status, provider_id: providerId, provider: { ...a1.provider, id: providerId } })] }],
  });

  it("checks in today's scheduled arrival with one click on the block", async () => {
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(todayData('scheduled'));
    let finish!: (a: appointmentsApi.Appointment) => void;
    vi.mocked(appointmentsApi.checkIn).mockReturnValue(new Promise((r) => { finish = r; }));
    renderAppointments();
    const checkIn = await screen.findByRole('button', { name: /^Check in: .*Sara Ali/ });
    await userEvent.dblClick(checkIn);
    await act(async () => finish(appt({ status: 'checked_in' })));
    expect(appointmentsApi.checkIn).toHaveBeenCalledTimes(1);
    expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a1');
    expect(await screen.findByText('Sara Ali is checked in')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers no block check-in on another day, after arrival, or without update access', async () => {
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(dayData);
    renderAppointments();
    await screen.findByRole('button', { name: /09:00–09:30 · Sara Ali · Scheduled/ });
    expect(screen.queryByRole('button', { name: /^Check in:/ })).toBeNull();
    cleanup();
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(todayData('checked_in'));
    renderAppointments();
    await screen.findByRole('button', { name: /Sara Ali · Checked in/ });
    expect(screen.queryByRole('button', { name: /^Check in:/ })).toBeNull();
    cleanup();
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(todayData('scheduled'));
    renderAppointments({ ...doctorUser, permissions: doctorUser.permissions.filter((p) => p !== 'appointments:update') });
    await screen.findByRole('button', { name: /Sara Ali · Scheduled/ });
    expect(screen.queryByRole('button', { name: /^Check in:/ })).toBeNull();
  });

  it("shows the server's reason when a block check-in is refused", async () => {
    vi.mocked(appointmentsApi.calendar).mockResolvedValue(todayData('scheduled'));
    vi.mocked(appointmentsApi.checkIn).mockRejectedValue(makeApiError(409, 'Appointment is not for today'));
    renderAppointments();
    await userEvent.click(await screen.findByRole('button', { name: /^Check in: .*Sara Ali/ }));
    expect(await screen.findByText('Appointment is not for today')).toBeInTheDocument();
  });
});
