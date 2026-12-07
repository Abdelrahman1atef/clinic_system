import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Waitlist from '../../pages/Waitlist';
import * as waitlistApi from '../../api/waitlist';
import * as providersApi from '../../api/providers';
import * as patientsApi from '../../api/patients';
import * as branchesApi from '../../api/branches';
import ProviderScheduleDialog from '../../components/appointments/ProviderScheduleDialog';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import * as appointmentsApi from '../../api/appointments';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { adminUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';
import { timeValue } from '../timeField';

// The schedule has loaded once the first range shows its 09:00 opening time.
const scheduleLoaded = (dialog: HTMLElement) => waitFor(() => expect(timeValue(within(dialog).getAllByLabelText('Opens')[0])).toBe('09:00'));

vi.mock('../../api/waitlist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/waitlist')>();
  return { ...actual, list: vi.fn(), add: vi.fn(), update: vi.fn(), remove: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn(), getSchedule: vi.fn(), setSchedule: vi.fn() };
});
vi.mock('../../api/patients');
vi.mock('../../api/branches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/branches')>();
  return { ...actual, listWorkingHours: vi.fn(), listRooms: vi.fn() };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, slots: vi.fn(), book: vi.fn(), nextAvailable: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/treatment-plans')>()), listForPatient: vi.fn(async () => ({ items: [] })) }));
// Audit A2-2: the booking dialog lists the branch's services (its Service select).
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});

// Sunday–Thursday 09:00–17:00 with a 13:00–14:00 break; Friday and Saturday closed.
const branchHours = [0, 1, 2, 3, 4].map((day) => ({
  id: `h${day}`, branch_id: 'br1', day_of_week: day, start_time: '09:00', end_time: '17:00', is_open: true, break_start: '13:00', break_end: '14:00',
}));

const entry: waitlistApi.WaitlistEntry = {
  id: 'w1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', preferred_date: '2026-10-06T00:00:00.000Z', preferred_time: 'morning', service_id: null, notes: null,
  status: 'waiting', priority: 2, created_at: '', patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' }, service: null,
};

describe('<Waitlist>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(waitlistApi.list).mockReset().mockResolvedValue([entry, { ...entry, id: 'w2', status: 'expired', provider: null, patient: { ...entry.patient, id: 'p2', first_name: 'Old', last_name: 'Entry' } }]);
    vi.mocked(waitlistApi.add).mockReset();
    vi.mocked(waitlistApi.update).mockReset();
    vi.mocked(waitlistApi.remove).mockReset();
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([{ id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: '', specialty: null, branch_id: 'br1' }]);
    vi.mocked(patientsApi.search).mockReset();
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue([]);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 });
  });

  const renderWaitlist = () => renderPage(<ToastProvider><Waitlist /></ToastProvider>, { route: '/waitlist', path: '/waitlist' });

  it('lists entries with status, preference and the allowed next steps', async () => {
    renderWaitlist();
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Waiting')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Expired')).toBeInTheDocument();
    expect(within(rows[0]).getByText(/Morning/)).toBeInTheDocument();
    expect(screen.getByText('Any provider')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark contacted' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to waiting' })).toBeInTheDocument();
  });

  it('moves an entry to contacted and filters by status', async () => {
    vi.mocked(waitlistApi.update).mockResolvedValue({ ...entry, status: 'contacted' });
    renderWaitlist();
    await screen.findByText('Sara Ali');
    await userEvent.click(screen.getByRole('button', { name: 'Mark contacted' }));
    await waitFor(() => expect(waitlistApi.update).toHaveBeenCalledWith('w1', { status: 'contacted' }));
    expect(await screen.findByText('Waitlist updated')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'waiting');
    await waitFor(() => expect(waitlistApi.list).toHaveBeenLastCalledWith('waiting'));
  });

  it('adds a patient to the waitlist', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([{ id: 'p9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Said', phone: '+966500000009', status: 'active' }]);
    vi.mocked(waitlistApi.add).mockResolvedValue({ ...entry, id: 'w9' });
    renderWaitlist();
    await screen.findByText('Sara Ali');
    await userEvent.click(screen.getByRole('button', { name: 'Add to waitlist' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('searchbox'), 'Nour{enter}');
    await userEvent.click(await within(dialog).findByRole('option', { name: /Nour Said/ }));
    await userEvent.selectOptions(within(dialog).getByLabelText(/Preferred time/), 'evening');
    await userEvent.type(within(dialog).getByLabelText(/Preferred date/), '2026-10-20');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(waitlistApi.add).toHaveBeenCalledWith({ patient_id: 'p9', provider_id: undefined, preferred_date: '2026-10-20', preferred_time: 'evening', notes: undefined }));
    expect(await screen.findByText('Added to the waitlist')).toBeInTheDocument();
  });

  it('removes an entry after confirmation and surfaces API errors', async () => {
    vi.mocked(waitlistApi.remove).mockResolvedValue(entry);
    renderWaitlist();
    await screen.findByText('Sara Ali');
    await userEvent.click(screen.getByRole('button', { name: 'Delete: Sara Ali' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Remove Sara Ali from the waitlist?')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(waitlistApi.remove).toHaveBeenCalledWith('w1'));

    vi.mocked(waitlistApi.update).mockRejectedValue(makeApiError(409, 'Cannot move from expired to booked'));
    await userEvent.click(screen.getByRole('button', { name: 'Back to waiting' }));
    expect(await screen.findByText('Cannot move from expired to booked')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderWaitlist();
    expect(await screen.findByRole('heading', { level: 1, name: /قائمة انتظار الحجز/ })).toBeInTheDocument();
    await screen.findByText('Sara Ali');
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('في الانتظار')).toBeInTheDocument();
  });
});

describe('<ProviderScheduleDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.getSchedule).mockReset().mockResolvedValue([{ id: 's1', day_of_week: 0, start_time: '09:00', end_time: '12:00', slot_duration: 30 }]);
    vi.mocked(providersApi.setSchedule).mockReset();
    vi.mocked(branchesApi.listWorkingHours).mockReset().mockResolvedValue(branchHours);
  });

  it('loads the weekly schedule, adds a range and saves the full list', async () => {
    vi.mocked(providersApi.setSchedule).mockResolvedValue([]);
    const onClose = vi.fn();
    renderPage(<ToastProvider><ProviderScheduleDialog provider={{ id: 'u2', first_name: 'Dina', last_name: 'Doctor' }} onClose={onClose} /></ToastProvider>);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Schedule — Dina Doctor');
    await scheduleLoaded(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add hours: Monday' }));
    const starts = within(dialog).getAllByLabelText('Opens');
    expect(starts).toHaveLength(2);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(providersApi.setSchedule).toHaveBeenCalledWith('u2', [
        { day_of_week: 0, start_time: '09:00', end_time: '12:00', slot_duration: 30 },
        { day_of_week: 1, start_time: '09:00', end_time: '13:00', slot_duration: 30 },
      ])
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows a server error on the offending entry', async () => {
    vi.mocked(providersApi.setSchedule).mockRejectedValue(makeApiError(400, 'Validation failed', { 'entries[0].start_time': 'The schedule must fall within the branch working hours' }));
    renderPage(<ToastProvider><ProviderScheduleDialog provider={{ id: 'u2', first_name: 'Dina', last_name: 'Doctor' }} onClose={() => {}} /></ToastProvider>);
    const dialog = await screen.findByRole('dialog');
    await scheduleLoaded(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('The schedule must fall within the branch working hours')).toBeInTheDocument();
  });

  // ---- 014 US6 (S007-9) — branch hours and copying a day ------------------------------------------------------
  const renderSchedule = () =>
    renderPage(<ToastProvider><ProviderScheduleDialog provider={{ id: 'u2', first_name: 'Dina', last_name: 'Doctor' }} onClose={() => undefined} /></ToastProvider>);

  it('marks closed days and starts a new range from the branch hours of that day', async () => {
    renderSchedule();
    const dialog = await screen.findByRole('dialog');
    await scheduleLoaded(dialog);
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Add hours: Friday' })).toBeNull());
    expect(within(dialog).getAllByText('Branch closed').length).toBe(2);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add hours: Tuesday' }));
    const starts = within(dialog).getAllByLabelText('Opens');
    const ends = within(dialog).getAllByLabelText('Closes');
    expect(timeValue(starts.at(-1)!)).toBe('09:00');
    expect(timeValue(ends.at(-1)!)).toBe('13:00');
  });

  it("copies a day's ranges to the other open days and saves them in one request", async () => {
    vi.mocked(providersApi.getSchedule).mockResolvedValue([
      { id: 's1', day_of_week: 0, start_time: '09:00', end_time: '13:00', slot_duration: 30 },
      { id: 's2', day_of_week: 0, start_time: '14:00', end_time: '17:00', slot_duration: 30 },
    ]);
    vi.mocked(providersApi.setSchedule).mockResolvedValue([]);
    renderSchedule();
    const dialog = await screen.findByRole('dialog');
    await scheduleLoaded(dialog);
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Add hours: Friday' })).toBeNull());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy to other open days: Sunday' }));
    const chooser = within(dialog).getByRole('group', { name: 'Copy to other open days' });
    expect(within(chooser).getAllByRole('checkbox').map((c) => (c as HTMLInputElement).checked)).toEqual([true, true, true, true]);
    await userEvent.click(within(chooser).getByRole('button', { name: 'Apply' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(providersApi.setSchedule).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(providersApi.setSchedule).mock.calls[0][1];
    expect(sent).toHaveLength(10);
    expect(new Set(sent.map((e) => e.day_of_week))).toEqual(new Set([0, 1, 2, 3, 4]));
  });
});

describe('<Waitlist> Book (015)', () => {
  const renderWaitlist = () => renderPage(<ToastProvider><Waitlist /></ToastProvider>, { route: '/waitlist', path: '/waitlist' });
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([{ id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: '', specialty: null, branch_id: 'br1' }]);
    vi.mocked(patientsApi.search).mockReset();
  });

  // ---- 015 US1 (S007-8) - Book from the waitlist ---------------------------------------------------
    const future = { ...entry, preferred_date: '2030-03-10T00:00:00.000Z' };

    beforeEach(() => {
      vi.mocked(waitlistApi.list).mockResolvedValue([future]);
      vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue([]);
      vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: '2030-03-10', provider_id: 'u2', duration: 30, step: 30, holiday: false, slots: [{ start_time: '10:00', end_time: '10:30' }] });
      vi.mocked(appointmentsApi.book).mockReset();
    });

    it('opens the booking dialog with the patient, doctor and date, and books with waitlist_id', async () => {
      vi.mocked(appointmentsApi.book).mockResolvedValue({ id: 'a1', appointment_number: 'APT-00042' } as appointmentsApi.Appointment);
      renderWaitlist();
      await userEvent.click(await screen.findByRole('button', { name: 'Book: Sara Ali' }));
      const dialog = await screen.findByRole('dialog', { name: 'Book an appointment' });
      expect(within(dialog).getByText('Sara Ali')).toBeInTheDocument();
      expect(within(dialog).getByLabelText(/Provider/)).toHaveValue('u2');
      expect(within(dialog).getByLabelText(/^Date/)).toHaveValue('2030-03-10');
      await userEvent.click(await within(dialog).findByRole('radio', { name: '10:00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Book appointment' }));
      await waitFor(() => expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'u2', date: '2030-03-10', start_time: '10:00', waitlist_id: 'w1' })));
      expect(await screen.findByText('Appointment APT-00042 booked from the waitlist')).toBeInTheDocument();
      await waitFor(() => expect(vi.mocked(waitlistApi.list).mock.calls.length).toBeGreaterThan(1));
    });

    it('hides Book from a role without appointments:update', async () => {
      renderPage(<ToastProvider><Waitlist /></ToastProvider>, { route: '/waitlist', path: '/waitlist', user: { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'appointments:update') } });
      await screen.findByText('Sara Ali');
      expect(screen.queryByRole('button', { name: /^Book:/ })).toBeNull();
    });

    it('shows the appointment number on a booked row and offers no Book there', async () => {
      vi.mocked(waitlistApi.list).mockResolvedValue([{ ...future, status: 'booked', appointment: { id: 'a1', appointment_number: 'APT-00042', date: '2030-03-10T00:00:00.000Z', start_time: '10:00' } }]);
      renderWaitlist();
      expect(await screen.findByText(/Booked · APT-00042/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Book:/ })).toBeNull();
    });
});
