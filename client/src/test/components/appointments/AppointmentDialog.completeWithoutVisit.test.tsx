import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppointmentDialog } from '../../../components/appointments/AppointmentDialog';
import * as appointmentsApi from '../../../api/appointments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, receptionistUser } from '../../mocks/api';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  get: vi.fn(),
  complete: vi.fn(),
}));
vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(async () => null), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const appt = (over: Partial<appointmentsApi.Appointment> = {}): appointmentsApi.Appointment => ({
  id: 'a1', branch_id: 'br1', patient_id: 'p1', provider_id: 'u2', room_id: null, service_id: null, appointment_number: 'APT-00058', date: `${localToday()}T00:00:00.000Z`,
  start_time: '09:00', end_time: '09:30', duration: 30, type: 'new', status: 'in_progress', priority: 'normal', chief_complaint: null, notes: null,
  check_in_time: '2026-10-27T09:00:00.000Z', check_out_time: null, cancellation_reason: null, source: 'phone', rescheduled_from: null, rebooked_from: null, created_at: '',
  updated_at: '2026-10-27T10:00:00.000Z', encounter: null,
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, specialty: null },
  room: null, service: null,
  ...over,
});

const desk = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'appointments:update'], scopes: { ...receptionistUser.scopes, 'appointments:update': 'all' } as Record<string, string> };

/** Audit CLN-13 (D9): an appointment with no visit is closed only by an Owner or Admin, with a reason; the desk is told why it cannot. */
describe('<AppointmentDialog> - complete without a visit (D9)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.complete).mockReset().mockResolvedValue(appt({ status: 'completed' }));
  });

  it('an Owner or Admin is asked for a reason, which goes with the completion', async () => {
    const user = userEvent.setup();
    renderPage(<AppointmentDialog appointment={appt()} onClose={vi.fn()} onChanged={vi.fn()} />, { user: adminUser });
    await user.click(await screen.findByRole('button', { name: 'Complete without a visit' }));
    expect(appointmentsApi.complete).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Complete without a visit' });
    await user.type(within(dialog).getByRole('textbox'), 'Seen elsewhere, no record needed');
    await user.click(within(dialog).getByRole('button', { name: 'Complete' }));
    await waitFor(() => expect(appointmentsApi.complete).toHaveBeenCalledWith('a1', 'Seen elsewhere, no record needed'));
  });

  it('the desk gets no Complete action and a note saying why', async () => {
    renderPage(<AppointmentDialog appointment={appt()} onClose={vi.fn()} onChanged={vi.fn()} />, { user: desk });
    expect(await screen.findByTestId('complete-needs-visit')).toHaveTextContent(/no visit/i);
    expect(screen.queryByRole('button', { name: 'Complete without a visit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
  });

  it('an appointment with a visit keeps its plain Complete for everyone and no note', async () => {
    const withVisit = appt({ encounter: { id: 'e1', encounter_number: 'ENC-1', status: 'completed' } as appointmentsApi.AppointmentVisit });
    renderPage(<AppointmentDialog appointment={withVisit} onClose={vi.fn()} onChanged={vi.fn()} />, { user: desk });
    expect(await screen.findByRole('button', { name: 'Complete' })).toBeInTheDocument();
    expect(screen.queryByTestId('complete-needs-visit')).toBeNull();
  });
});
