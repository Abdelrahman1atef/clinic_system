import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppointmentIntakeSection } from '../../../components/intake/AppointmentIntakeSection';
import { intakeApi } from '../../../api/intake';
import type { Appointment, AppointmentStatus } from '../../../api/appointments';
import { renderPage } from '../../render';
import { adminUser, doctorUser, receptionistUser } from '../../mocks/api';
import { addDays, localToday } from '../../../utils/date';
import { switchLanguage } from '../../setup';
import { intake, partialIntake } from './fixtures';

vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const appointment = (over: Partial<Appointment> = {}): Appointment =>
  ({
    id: 'a1', appointment_number: 'APT-00001', status: 'checked_in', date: `${localToday()}T00:00:00.000Z`, start_time: '09:00', end_time: '09:30',
    patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null, phone: '+966500000001', no_show_count: 0, no_show_flag: false },
    ...over,
  }) as Appointment;

/** The front desk as shipped in v1.15: reads appointments and records intakes, no access to visits. */
const desk = receptionistUser;
/** A custom role that only reads appointments. */
const viewer = { ...receptionistUser, permissions: ['appointments:read'] };
/** Reads visits (so sees the intake) but may not record one. */
const reader = { ...doctorUser, permissions: doctorUser.permissions.filter((p) => p !== 'encounters:record_intake') };

const renderSection = (a: Appointment = appointment(), user: typeof adminUser = desk) => renderPage(<AppointmentIntakeSection appointment={a} />, { user });

/** contracts/ui.md §3 — the *Intake* section of the appointment dialog (020 US1). */
describe('<AppointmentIntakeSection>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.saveForAppointment).mockReset();
  });

  it('renders nothing and makes no request without the right to read the intake', () => {
    renderSection(appointment(), viewer);
    expect(screen.queryByRole('heading', { name: 'Intake' })).toBeNull();
    expect(screen.queryByText('No intake recorded')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record intake' })).toBeNull();
    expect(intakeApi.getForAppointment).not.toHaveBeenCalled();
  });

  it('shows a skeleton while loading, then the recorded values', async () => {
    let resolve: (value: ReturnType<typeof intake>) => void = () => undefined;
    vi.mocked(intakeApi.getForAppointment).mockReturnValue(new Promise((r) => { resolve = r; }));
    renderSection();
    expect(screen.getByRole('heading', { name: 'Intake' })).toBeInTheDocument();
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(intakeApi.getForAppointment).toHaveBeenCalledWith('a1');

    resolve(intake());
    expect(await screen.findByText('120/80')).toBeInTheDocument();
    expect(screen.queryByText('Loading...')).toBeNull();
    expect(screen.getByText('Body-mass index').nextElementSibling).toHaveTextContent('25.2');
    expect(screen.getByRole('button', { name: 'Edit intake' })).toBeInTheDocument();
  });

  it('says "No intake recorded" when there is none', async () => {
    renderSection();
    expect(await screen.findByText('No intake recorded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record intake' })).toBeInTheDocument();
  });

  it.each(['scheduled', 'confirmed', 'checked_in'] as AppointmentStatus[])('offers Record intake on a %s appointment of today, not on another day', async (status) => {
    const { unmount } = renderSection(appointment({ status }));
    expect(await screen.findByRole('button', { name: 'Record intake' })).toBeInTheDocument();
    unmount();

    for (const date of [addDays(localToday(), -1), addDays(localToday(), 1)]) {
      const other = renderSection(appointment({ status, date: `${date}T00:00:00.000Z` }));
      expect(await screen.findByText('No intake recorded')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Record intake' })).toBeNull();
      other.unmount();
    }
  });

  it('offers Record intake while the appointment is in progress, whatever its date', async () => {
    renderSection(appointment({ status: 'in_progress', date: `${addDays(localToday(), -1)}T00:00:00.000Z` }));
    expect(await screen.findByRole('button', { name: 'Record intake' })).toBeInTheDocument();
  });

  it.each(['completed', 'cancelled', 'no_show'] as AppointmentStatus[])('shows a %s appointment\'s intake read-only', async (status) => {
    vi.mocked(intakeApi.getForAppointment).mockResolvedValue(intake());
    renderSection(appointment({ status }));
    expect(await screen.findByText('120/80')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit intake' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record intake' })).toBeNull();
  });

  it('shows the values without an action to a reader of visits who may not record', async () => {
    vi.mocked(intakeApi.getForAppointment).mockResolvedValue(intake());
    renderSection(appointment(), reader);
    expect(await screen.findByText('120/80')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit intake' })).toBeNull();
  });

  it('shows the new values after a save and relabels the action "Edit intake"', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForAppointment).mockResolvedValue(partialIntake({ pulse: 64 }));
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Record intake' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record intake' });
    expect(within(dialog).getByText('Sara Ali')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Pulse'), '64');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(intakeApi.saveForAppointment).toHaveBeenCalledWith('a1', expect.objectContaining({ pulse: 64, systolic: null })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Record intake' })).toBeNull());
    expect(screen.getByText('Pulse').nextElementSibling).toHaveTextContent('64 bpm');
    expect(screen.queryByText('No intake recorded')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit intake' })).toBeInTheDocument();
    // The values come from the save response: no second read.
    expect(intakeApi.getForAppointment).toHaveBeenCalledTimes(1);
  });

  it('shows the failure when the intake cannot be loaded', async () => {
    vi.mocked(intakeApi.getForAppointment).mockRejectedValue(new Error('offline'));
    renderSection();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No intake recorded')).toBeNull();
  });
});
