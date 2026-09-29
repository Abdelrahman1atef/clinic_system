import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RescheduleConfirmDialog from '../../../components/appointments/RescheduleConfirmDialog';
import * as appointmentsApi from '../../../api/appointments';
import type * as providersApi from '../../../api/providers';
import type * as branchesApi from '../../../api/branches';
import { makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, reschedule: vi.fn() };
});

const drA = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null } as providersApi.Provider;
const drB = { id: 'u3', first_name: 'Omar', last_name: 'Ortho', first_name_ar: null, last_name_ar: null } as providersApi.Provider;
const rooms = [{ id: 'r1', name: 'Chair 1' }, { id: 'r2', name: 'Surgery' }] as branchesApi.Room[];
const appointment = {
  id: 'a1', appointment_number: 'APT-00001', provider_id: 'u2', room_id: 'r1', date: '2030-01-06T00:00:00.000Z', start_time: '10:00', end_time: '11:00', duration: 60,
  patient: { first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null },
} as unknown as appointmentsApi.Appointment;
const target = { date: '2030-01-06', start_time: '10:30', provider_id: 'u3', room_id: 'r2' };

const renderDialog = (over: Partial<Parameters<typeof RescheduleConfirmDialog>[0]> = {}) => {
  const props = { appointment, target, providers: [drA, drB], rooms, onClose: vi.fn(), onDone: vi.fn(), ...over };
  render(<RescheduleConfirmDialog {...props} />);
  return props;
};

describe('<RescheduleConfirmDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.reschedule).mockReset();
  });

  it('shows old and new date, time, provider and room', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: 'Confirm reschedule' });
    expect(dialog).toHaveTextContent('Sara Ali');
    expect(dialog).toHaveTextContent('10:00 AM–11:00 AM');
    expect(dialog).toHaveTextContent('10:30 AM');
    expect(dialog).toHaveTextContent('Dina Doctor');
    expect(dialog).toHaveTextContent('Omar Ortho');
    expect(dialog).toHaveTextContent('Chair 1');
    expect(dialog).toHaveTextContent('Surgery');
  });

  it('posts the move with the reason and hands the new appointment back', async () => {
    const created = { ...appointment, id: 'a2' } as appointmentsApi.Appointment;
    vi.mocked(appointmentsApi.reschedule).mockResolvedValue(created);
    const props = renderDialog();
    await userEvent.type(screen.getByLabelText('Reason'), 'Doctor delayed');
    await userEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith(created));
    expect(appointmentsApi.reschedule).toHaveBeenCalledWith('a1', { date: '2030-01-06', start_time: '10:30', provider_id: 'u3', room_id: 'r2', reason: 'Doctor delayed' });
  });

  it('omits provider, room and reason when they are not part of the move', async () => {
    vi.mocked(appointmentsApi.reschedule).mockResolvedValue(appointment);
    renderDialog({ target: { date: '2030-01-07', start_time: '09:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    await waitFor(() => expect(appointmentsApi.reschedule).toHaveBeenCalledWith('a1', { date: '2030-01-07', start_time: '09:00' }));
  });

  it('keeps the dialog open and shows the server refusal', async () => {
    vi.mocked(appointmentsApi.reschedule).mockRejectedValue(makeApiError(409, 'The provider already has an appointment at this time'));
    const props = renderDialog();
    await userEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    expect(await screen.findByText('The provider already has an appointment at this time')).toBeInTheDocument();
    expect(props.onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Confirm reschedule' })).toBeInTheDocument();
  });

  it('disables the buttons while saving', async () => {
    vi.mocked(appointmentsApi.reschedule).mockReturnValue(new Promise(() => {}));
    renderDialog();
    await userEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('renders nothing open without a target', () => {
    renderDialog({ target: null });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
