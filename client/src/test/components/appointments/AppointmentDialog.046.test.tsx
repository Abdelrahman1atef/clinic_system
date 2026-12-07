import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppointmentDialog } from '../../../components/appointments/AppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { addDays, formatDay, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  get: vi.fn(),
  checkIn: vi.fn(),
  noShow: vi.fn(),
  undoNoShow: vi.fn(),
  visitCategory: vi.fn(async () => ({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 })),
}));
vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(async () => null), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const appt = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00046', date: `${localToday()}T00:00:00.000Z`,
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'scheduled', priority: 'normal', chief_complaint: null, notes: null,
  check_in_time: null, check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '',
  updated_at: '2026-10-27T10:00:00.000Z',
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null, service: null,
  ...over,
});

/**
 * 046 (MVP v1.44 §8 rules 28–29): an arrival on another day is checked in only after the desk confirms the warning (the visit moves
 * to today and is paid first); a no-show before its time asks first; a no-show can be undone; an early arrival is never let in
 * without payment.
 */
describe('<AppointmentDialog> — 046 reception decisions', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.checkIn).mockReset().mockResolvedValue(appt({ status: 'awaiting_payment', early_from_date: addDays(localToday(), 2) }));
    vi.mocked(appointmentsApi.noShow).mockReset().mockResolvedValue(appt({ status: 'no_show' }));
    vi.mocked(appointmentsApi.undoNoShow).mockReset().mockResolvedValue(appt({ status: 'scheduled' }));
  });

  // Audit F-014: the date row reads like every other date on screen, not as ISO text.
  it('writes the appointment date as day/month/year, not as ISO text', async () => {
    renderPage(<AppointmentDialog appointment={appt({ date: '2026-10-23T00:00:00.000Z' })} onClose={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByText('23/10/2026')).toBeInTheDocument();
    expect(screen.queryByText('2026-10-23')).toBeNull();
  });

  it('a check-in on another day warns first and, confirmed, checks in today (early)', async () => {
    const user = userEvent.setup();
    const later = addDays(localToday(), 2);
    renderPage(<AppointmentDialog appointment={appt({ date: `${later}T00:00:00.000Z` })} onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Check in' }));
    expect(appointmentsApi.checkIn).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('dialog', { name: 'Please confirm' });
    expect(confirm).toHaveTextContent(formatDay(later, 'en')); // F-014: a date reads as every other date, never the ISO text
    expect(confirm).toHaveTextContent(/moves it to today/);
    await user.click(within(confirm).getByRole('button', { name: 'Check in today' }));
    await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a1', { early: true }));
  });

  it('a check-in of today\'s appointment needs no confirmation', async () => {
    const user = userEvent.setup();
    renderPage(<AppointmentDialog appointment={appt()} onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a1'));
    expect(screen.queryByRole('dialog', { name: 'Please confirm' })).toBeNull();
  });

  it('a no-show before the appointment\'s time asks first, then marks it (early)', async () => {
    const user = userEvent.setup();
    renderPage(<AppointmentDialog appointment={appt({ date: `${addDays(localToday(), 1)}T00:00:00.000Z` })} onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'No-show' }));
    const confirm = await screen.findByRole('dialog', { name: 'Please confirm' });
    await user.click(within(confirm).getByRole('button', { name: 'Mark no-show' }));
    await waitFor(() => expect(appointmentsApi.noShow).toHaveBeenCalledWith('a1', { early: true }));
  });

  it('a past appointment is marked a no-show without asking', async () => {
    const user = userEvent.setup();
    renderPage(<AppointmentDialog appointment={appt({ date: `${addDays(localToday(), -1)}T00:00:00.000Z` })} onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'No-show' }));
    await waitFor(() => expect(appointmentsApi.noShow).toHaveBeenCalledWith('a1'));
  });

  it('offers Undo no-show on a no-show', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    renderPage(<AppointmentDialog appointment={appt({ status: 'no_show', date: `${addDays(localToday(), -1)}T00:00:00.000Z` })} onClose={vi.fn()} onChanged={onChanged} />);
    await user.click(await screen.findByRole('button', { name: 'Undo no-show' }));
    await waitFor(() => expect(appointmentsApi.undoNoShow).toHaveBeenCalledWith('a1'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows the warning the server gave with an early check-in (a clash with the doctor\'s day)', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.checkIn).mockResolvedValue({ ...appt({ status: 'checked_in' }), warnings: ['appointment.early_overlap'] });
    renderPage(<AppointmentDialog appointment={appt({ date: `${addDays(localToday(), 1)}T00:00:00.000Z` })} onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Check in' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Please confirm' })).getByRole('button', { name: 'Check in today' }));
    expect(await screen.findByText(/it overlaps another appointment of the doctor today/)).toBeInTheDocument();
  });

  it('when the server\'s clock says the appointment has not started, the no-show asks first anyway', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.noShow)
      .mockRejectedValueOnce(makeApiError(409, 'Not started yet', {}, { date: localToday(), time: '23:59' }))
      .mockResolvedValueOnce(appt({ status: 'no_show' }));
    renderPage(<AppointmentDialog appointment={appt({ start_time: '00:00', end_time: '00:30' })} onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'No-show' }));
    const confirm = await screen.findByRole('dialog', { name: 'Please confirm' });
    await user.click(within(confirm).getByRole('button', { name: 'Mark no-show' }));
    await waitFor(() => expect(appointmentsApi.noShow).toHaveBeenLastCalledWith('a1', { early: true }));
  });

  it('an early arrival waiting to pay shows its booked day and is never let in without payment', async () => {
    const booked = addDays(localToday(), 2);
    renderPage(<AppointmentDialog appointment={appt({ status: 'awaiting_payment', check_in_time: new Date().toISOString(), early_from_date: booked })} onClose={vi.fn()} onChanged={vi.fn()} />);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(`Booked for ${booked}`);
    expect(within(dialog).queryByRole('button', { name: 'Let in without payment' })).toBeNull();
  });
});
