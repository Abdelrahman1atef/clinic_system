import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppointmentsTab } from '../../../../components/patients/hub/AppointmentsTab';
import * as appointmentsApi from '../../../../api/appointments';
import { renderPage } from '../../../render';
import { addDays, localToday } from '../../../../utils/date';
import { appointmentRow } from './fixtures';

vi.mock('../../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../api/appointments')>();
  return { ...actual, list: vi.fn(), get: vi.fn() };
});
// The appointment dialog reads the appointment's intake.
vi.mock('../../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../api/intake')>();
  const fns = { getForAppointment: vi.fn().mockResolvedValue(null), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const render = (onChanged = vi.fn()) => renderPage(<AppointmentsTab patientId="p1" onChanged={onChanged} />, { route: '/patients/p1?tab=appointments', path: '/patients/:id' });

/** 021 US1 (FR-007, ui §2): the hub's *Appointments* tab — upcoming and past, each row opening the dialog. */
describe('<AppointmentsTab>', () => {
  beforeEach(() => {
    vi.mocked(appointmentsApi.list).mockReset().mockImplementation(async (q = {}) =>
      q.to
        ? { items: [appointmentRow({ id: 'a0', appointment_number: 'APT-00000', date: '2026-01-05T00:00:00.000Z', status: 'completed' })], total: 1, skip: 0, take: 20 }
        : { items: [appointmentRow()], total: 1, skip: 0, take: 20 }
    );
  });

  it('opens on the upcoming appointments with status, provider, service and room', async () => {
    render();
    const row = (await screen.findByText('APT-00001')).closest('tr') as HTMLElement;
    expect(appointmentsApi.list).toHaveBeenCalledWith({ patient_id: 'p1', from: localToday(), order: 'asc', skip: 0, take: 20 });
    expect(within(row).getByText('Scheduled')).toBeInTheDocument();
    expect(within(row).getByText('Dina Doctor')).toBeInTheDocument();
    expect(within(row).getByText('Check-up')).toBeInTheDocument();
    expect(within(row).getByText('Chair 1')).toBeInTheDocument();
  });

  it('switches to the past ones, newest first', async () => {
    const user = userEvent.setup();
    render();
    await screen.findByText('APT-00001');
    await user.click(screen.getByRole('radio', { name: 'Past' }));
    expect(await screen.findByText('APT-00000')).toBeInTheDocument();
    expect(appointmentsApi.list).toHaveBeenLastCalledWith({ patient_id: 'p1', to: addDays(localToday(), -1), order: 'desc', skip: 0, take: 20 });
    expect(screen.queryByText('APT-00001')).toBeNull();
  });

  it('opens the appointment dialog from a row', async () => {
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByText('APT-00001'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/APT-00001/)).toBeInTheDocument();
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('pages when there are more than one page', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.list).mockResolvedValue({ items: [appointmentRow()], total: 30, skip: 0, take: 20 });
    render();
    await screen.findByText('APT-00001');
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(appointmentsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 20, take: 20 })));
  });

  it('shows an empty state', async () => {
    vi.mocked(appointmentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    render();
    expect(await screen.findByText('No upcoming appointments')).toBeInTheDocument();
  });
});
