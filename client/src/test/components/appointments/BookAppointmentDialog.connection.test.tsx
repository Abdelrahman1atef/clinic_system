import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookAppointmentDialog, type BookingInitial } from '../../../components/appointments/BookAppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import type * as providersApi from '../../../api/providers';
import type * as patientsApi from '../../../api/patients';
import { renderPage } from '../../render';
import { makeApiError } from '../../mocks/api';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, slots: vi.fn(), visitCategory: vi.fn(), book: vi.fn() };
});
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })) }));
// Audit A2-2: the dialog's Service select lists the branch's services.
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});

const drA: providersApi.Provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@c.com', specialty: null, branch_id: 'br1' };
const patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' } as patientsApi.Patient;
const day = addDays(localToday(), 6);

const renderDialog = (initial: BookingInitial = {}) =>
  renderPage(
    <BookAppointmentDialog open onClose={vi.fn()} onBooked={vi.fn()} providers={[drA]} rooms={[]} initial={{ patient, provider_id: 'u2', date: day, ...initial }} />,
    { route: '/appointments', path: '/appointments' }
  );

/**
 * 026 (R28, D17, US8 FR-042): a save is never retried automatically — the dialog stays open with whatever the
 * user typed, whether the service is offline, restarting (502/503/504) or rate-limited (429). This is already
 * the dialog's existing behaviour (it only closes/resets on a successful `book()`); these tests prove it holds
 * for the three new client error states too, not just the familiar validation-error case.
 */
describe('<BookAppointmentDialog> — keeps its values when the save fails (US8)', () => {
  beforeEach(async () => {
    vi.mocked(appointmentsApi.slots).mockReset().mockResolvedValue({ date: day, provider_id: 'u2', duration: 30, step: 30, holiday: false, slots: [{ start_time: '11:00', end_time: '11:30' }] });
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 });
    vi.mocked(appointmentsApi.book).mockReset();
  });

  const bookOnce = async () => {
    renderDialog();
    await waitFor(() => expect(screen.getByRole('radio')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('radio'));
    await userEvent.type(screen.getByLabelText(/Chief complaint/i), 'Tooth pain');
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
  };

  it.each([
    ['offline / the service restarting (no response, or 502/503/504)', makeApiError(503, 'The service is temporarily unavailable — please try again shortly.')],
    ['rate limited (429)', makeApiError(429, 'Too many attempts — try again in 5 minutes')],
  ])('%s: the dialog stays open with the typed complaint and the patient still chosen', async (_label, error) => {
    vi.mocked(appointmentsApi.book).mockRejectedValue(error);
    await bookOnce();

    expect(await screen.findByText(error.message)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Book an appointment' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Chief complaint/i)).toHaveValue('Tooth pain');
    expect(screen.getByText('Sara Ali')).toBeInTheDocument();
    expect(appointmentsApi.book).toHaveBeenCalledTimes(1);
  });

  it('a successful retry after the service recovers books normally, with the same typed values', async () => {
    const onBooked = vi.fn();
    vi.mocked(appointmentsApi.book)
      .mockRejectedValueOnce(makeApiError(503, 'The service is temporarily unavailable — please try again shortly.'))
      .mockResolvedValueOnce({ id: 'a1' } as appointmentsApi.Appointment);
    renderPage(
      <BookAppointmentDialog open onClose={vi.fn()} onBooked={onBooked} providers={[drA]} rooms={[]} initial={{ patient, provider_id: 'u2', date: day }} />,
      { route: '/appointments', path: '/appointments' }
    );
    await waitFor(() => expect(screen.getByRole('radio')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('radio'));
    await userEvent.type(screen.getByLabelText(/Chief complaint/i), 'Tooth pain');
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    await screen.findByText('The service is temporarily unavailable — please try again shortly.');

    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
    expect(appointmentsApi.book).toHaveBeenCalledTimes(2);
  });
});
