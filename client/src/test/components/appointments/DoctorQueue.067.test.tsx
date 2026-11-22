import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoctorQueue } from '../../../components/appointments/DoctorQueue';
import { TodayCard } from '../../../components/appointments/TodayCard';
import { WalkInCheckInDialog } from '../../../components/appointments/WalkInCheckInDialog';
import * as appointmentsApi from '../../../api/appointments';
import * as providersApi from '../../../api/providers';
import { localToday } from '../../../utils/date';
import { renderPage } from '../../render';
import { adminUser, doctorUser, makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { waitingCard } from './waitingFixtures';

vi.mock('../../../api/invoices');
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  checkIn: vi.fn(),
  walkIn: vi.fn(),
  visitCategory: vi.fn(),
}));

/** A doctor who may also call their own patients (Appointments Update, own). */
const callingDoctor = {
  ...doctorUser,
  permissions: [...doctorUser.permissions, 'appointments:update'],
  scopes: { ...doctorUser.scopes, 'appointments:update': 'own' },
} as typeof adminUser;

const renderQueue = (cards: appointmentsApi.TodayCard[], user = callingDoctor) =>
  renderPage(<DoctorQueue cards={cards} boardDate={localToday()} now={Date.now()} onChanged={vi.fn()} />, { user });

const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

/** 067 (MVP v1.66 §8 rule 32): the doctor's simple list — three tabs, one main button per row. */
describe('<DoctorQueue> — 067', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('opens on Waiting with the counts of the three tabs, in ticket order (a patient paying at the desk waits too)', async () => {
    renderQueue([
      waitingCard('a', 'checked_in', { ticket: 2 }),
      waitingCard('b', 'checked_in', { ticket: 1 }),
      waitingCard('e', 'awaiting_payment', { ticket: 3 }),
      waitingCard('c', 'in_progress', { ticket: 4 }),
      waitingCard('d', 'completed', { ticket: 5 }),
    ]);
    expect(screen.getByRole('radio', { name: /Waiting\s*3/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /In chair\s*1/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Done\s*1/ })).toBeInTheDocument();
    const names = within(screen.getByRole('list', { name: 'Waiting' })).getAllByRole('listitem').map((row) => within(row).getByText(/^Patient /).textContent);
    expect(names).toEqual(['Patient b', 'Patient a', 'Patient e']);
    // No reception or payment columns on the doctor's list.
    expect(screen.queryByText('Rana Reception · R-07')).not.toBeInTheDocument();
  });

  it('offers one main button for the next step: Call, then Start visit; nothing while the patient pays at the desk', () => {
    renderQueue([
      waitingCard('a', 'checked_in', { ticket: 1 }),
      waitingCard('b', 'checked_in', { ticket: 2, calledAt: new Date().toISOString(), callCount: 1 }),
      waitingCard('e', 'awaiting_payment', { ticket: 3 }),
    ]);
    expect(within(rowOf('Patient a')).getByRole('button', { name: 'Call' })).toBeInTheDocument();
    expect(within(rowOf('Patient a')).queryByRole('button', { name: 'Start visit' })).not.toBeInTheDocument();
    expect(within(rowOf('Patient b')).getByRole('button', { name: 'Start visit' })).toBeInTheDocument();
    expect(within(rowOf('Patient e')).getByText('At the desk — paying')).toBeInTheDocument();
    expect(within(rowOf('Patient e')).queryByRole('button', { name: /Start visit|Call/ })).not.toBeInTheDocument();
  });

  it('a doctor who may not call starts the visit at once; In chair continues it and Done opens it', async () => {
    const user = userEvent.setup();
    renderQueue([waitingCard('a', 'checked_in', { ticket: 1 }), waitingCard('c', 'in_progress', { ticket: 2 }), waitingCard('d', 'completed', { ticket: 3 })], doctorUser as typeof adminUser);
    expect(within(rowOf('Patient a')).getByRole('button', { name: 'Start visit' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /In chair/ }));
    expect(within(rowOf('Patient c')).getByRole('button', { name: 'Continue visit' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Done/ }));
    expect(within(rowOf('Patient d')).getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
  });

  it('flags both rows of a patient checked in twice (rule 33)', () => {
    const patient = waitingCard('a', 'checked_in').patient;
    renderQueue([waitingCard('a', 'checked_in', { ticket: 1 }), waitingCard('z', 'checked_in', { ticket: 2, patient })]);
    expect(screen.getAllByText('Checked in twice')).toHaveLength(2);
  });
});

const arrivals: appointmentsApi.OpenArrival[] = [{
  appointment_id: 'first', ticket_number: 7, status: 'checked_in', check_in_time: new Date().toISOString(),
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  checked_in_by: { id: 'u3', name: 'Ahmed Reception', name_ar: null, employee_number: 'R-01' },
}];
const alreadyArrived = () => makeApiError(409, 'This patient is already checked in today (ticket 7).', {}, { code: 'appointment.patient_already_arrived', arrivals });

const desk = { ...adminUser, roles: ['receptionist'], organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } } as typeof adminUser;

/** 067 (MVP v1.66 §8 rule 33): a second check-in shows the first one and goes ahead only on *Check in again*. */
describe('second arrival — 067', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([{ id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null } as unknown as providersApi.Provider]);
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: '0.00' });
    vi.mocked(appointmentsApi.walkIn).mockReset();
    vi.mocked(appointmentsApi.checkIn).mockReset();
  });

  it('the walk-in dialog lists the earlier check-in; Check in again confirms, Keep closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(appointmentsApi.walkIn).mockRejectedValueOnce(alreadyArrived()).mockResolvedValueOnce({ id: 'a2', status: 'checked_in', warnings: ['appointment.second_arrival'] } as never);
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={onClose} onDone={vi.fn()} />, { user: desk });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveValue('u2'));
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    const list = await screen.findByTestId('second-arrival-list');
    expect(list).toHaveTextContent('Ticket 7');
    expect(list).toHaveTextContent('Dina Doctor');
    expect(list).toHaveTextContent('checked in by Ahmed Reception');

    await user.click(screen.getByRole('button', { name: 'Check in again' }));
    await waitFor(() => expect(appointmentsApi.walkIn).toHaveBeenLastCalledWith(expect.objectContaining({ patient_id: 'p1', confirm_second_arrival: true })));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Keep the existing check-in closes the walk-in dialog without a second request', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(appointmentsApi.walkIn).mockRejectedValueOnce(alreadyArrived());
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={onClose} onDone={vi.fn()} />, { user: desk });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveValue('u2'));
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await user.click(await screen.findByRole('button', { name: 'Keep the existing check-in' }));
    expect(onClose).toHaveBeenCalled();
    expect(appointmentsApi.walkIn).toHaveBeenCalledTimes(1);
  });

  it('a Today card check-in asks first, then checks in with the confirmation', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.checkIn).mockRejectedValueOnce(alreadyArrived()).mockResolvedValueOnce({ id: 'b', status: 'checked_in', warnings: [] } as never);
    renderPage(<TodayCard card={waitingCard('b', 'scheduled')} boardDate={localToday()} now={Date.now()} onChanged={vi.fn()} />, { user: adminUser });
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Already checked in' });
    expect(within(dialog).getByTestId('second-arrival-list')).toHaveTextContent('Ticket 7');
    await user.click(within(dialog).getByRole('button', { name: 'Check in again' }));
    await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenLastCalledWith('b', { confirmSecondArrival: true }));
  });
});
