import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BulkRescheduleDialog } from '../../../components/appointments/BulkRescheduleDialog';
import * as appointmentsApi from '../../../api/appointments';
import type { Provider } from '../../../api/providers';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  bulkReschedule: vi.fn(),
}));

const DAY = '2030-01-07';
const appt = (id: string, start: string, end: string, first: string, status: appointmentsApi.AppointmentStatus = 'scheduled'): appointmentsApi.Appointment =>
  ({
    id, branch_id: 'br1', patient_id: `p-${id}`, provider_id: 'drA', room_id: null, service_id: null, appointment_number: `APT-${id}`, date: `${DAY}T00:00:00.000Z`,
    start_time: start, end_time: end, duration: 30, type: 'new', status, priority: 'normal', chief_complaint: null, notes: null, check_in_time: null, check_out_time: null,
    cancellation_reason: null, source: 'phone', rescheduled_from: null, created_at: '', updated_at: '',
    patient: { id: `p-${id}`, patient_number: `P-${id}`, first_name: first, last_name: 'Patient', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  }) as unknown as appointmentsApi.Appointment;

const providers = [
  { id: 'drA', first_name: 'Amal', last_name: 'One' },
  { id: 'drB', first_name: 'Badr', last_name: 'Two' },
] as unknown as Provider[];

/** The desk may message patients (Messages Send). */
const desk = { ...adminUser, permissions: [...adminUser.permissions, 'messages:send'], scopes: { ...adminUser.scopes, 'messages:send': 'all' } };

const day = [appt('a1', '09:00', '09:30', 'Huda'), appt('a2', '09:30', '10:00', 'Omar'), appt('a3', '10:00', '10:30', 'Laila', 'checked_in')];

/** The page around the dialog: after a run the calendar reloads and the doctor's column loses the moved appointment. */
function ReloadingCalendar({ onDone }: { onDone: () => void }) {
  const [items, setItems] = useState<appointmentsApi.Appointment[]>(() => day);
  return (
    <BulkRescheduleDialog
      open
      provider={{ id: 'drA', label: 'Amal One' }}
      date={DAY}
      appointments={items}
      providers={providers}
      onClose={vi.fn()}
      onDone={() => {
        onDone();
        setItems([day[1]]);
      }}
    />
  );
}

/**
 * 046 (MVP v1.44 §8 rule 30): *Reschedule day* — the doctor's open appointments of the day ticked, moved to another doctor (same
 * times) after a check that names the ones that do not fit, the patients told.
 */
describe('<BulkRescheduleDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.bulkReschedule).mockReset();
  });

  it('lists only the open appointments, checks a move to another doctor, then applies it', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    vi.mocked(appointmentsApi.bulkReschedule)
      .mockResolvedValueOnce({ preview: true, items: [{ id: 'a1', result: 'moved' }, { id: 'a2', result: 'skipped', refusal: 'errors.provider_double_booked', refusal_message: 'The provider is already booked at this time' }], moved: 1, cancelled: 0, skipped: 1, messages_sent: 0, messages_not_sent: 0 })
      .mockResolvedValueOnce({ preview: false, items: [{ id: 'a1', result: 'moved', message: 'sent' }, { id: 'a2', result: 'skipped', refusal: 'errors.provider_double_booked' }], moved: 1, cancelled: 0, skipped: 1, messages_sent: 1, messages_not_sent: 0 });
    renderPage(<ReloadingCalendar onDone={onDone} />);
    const dialog = await screen.findByRole('dialog');
    const list = within(dialog).getByRole('list', { name: "The doctor's appointments" });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list).not.toHaveTextContent('Laila');

    await user.selectOptions(within(dialog).getByLabelText('To doctor'), 'drB');
    await user.click(within(dialog).getByRole('button', { name: 'Check' }));
    await waitFor(() =>
      expect(appointmentsApi.bulkReschedule).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'drA', date: DAY, appointment_ids: ['a1', 'a2'], action: 'move', target_provider_id: 'drB', preview: true }))
    );
    expect(await within(dialog).findByText('1 can move, 0 would be cancelled, 1 do not fit.')).toBeInTheDocument();
    expect(within(list).getByText('Does not fit')).toBeInTheDocument();
    expect(within(list).getByText('The provider is already booked at this time')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Move 2' }));
    await waitFor(() => expect(appointmentsApi.bulkReschedule).toHaveBeenLastCalledWith(expect.objectContaining({ preview: false })));
    expect(onDone).toHaveBeenCalled();
    expect(await within(dialog).findByText(/Done: 1 moved, 0 cancelled, 1 left for you/)).toBeInTheDocument();
    // The calendar reloaded after the run (the moved row is no longer the doctor's): the dialog keeps its rows and their results.
    expect(within(screen.getByRole('list', { name: "The doctor's appointments" })).getByText('Huda Patient')).toBeInTheDocument();
    expect(screen.getByText('Moves')).toBeInTheDocument();
  });

  it('a cancel needs a reason and sends the message the desk wrote', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.bulkReschedule).mockResolvedValue({ preview: false, items: [], moved: 0, cancelled: 2, skipped: 0, messages_sent: 2, messages_not_sent: 0 });
    renderPage(<BulkRescheduleDialog open provider={{ id: 'drA', label: 'Amal One' }} date={DAY} appointments={day} providers={providers} onClose={vi.fn()} onDone={vi.fn()} />, { user: desk as typeof adminUser });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Cancel' }));
    const apply = within(dialog).getByRole('button', { name: 'Cancel 2' });
    expect(apply).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Reason for cancelling'), 'Doctor unwell');
    await user.click(apply);
    await waitFor(() =>
      expect(appointmentsApi.bulkReschedule).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'cancel', reason: 'Doctor unwell', notify: true, message: expect.stringContaining('the doctor is unavailable') })
      )
    );
  });
});
