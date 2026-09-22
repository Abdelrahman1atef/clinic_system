import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Waitlist from '../../pages/Waitlist';
import * as waitlistApi from '../../api/waitlist';
import * as providersApi from '../../api/providers';
import * as patientsApi from '../../api/patients';
import ProviderScheduleDialog from '../../components/appointments/ProviderScheduleDialog';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/waitlist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/waitlist')>();
  return { ...actual, list: vi.fn(), add: vi.fn(), update: vi.fn(), remove: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn(), getSchedule: vi.fn(), setSchedule: vi.fn() };
});
vi.mock('../../api/patients');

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
    expect(await screen.findByRole('heading', { level: 1, name: /قائمة الانتظار/ })).toBeInTheDocument();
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
  });

  it('loads the weekly schedule, adds a range and saves the full list', async () => {
    vi.mocked(providersApi.setSchedule).mockResolvedValue([]);
    const onClose = vi.fn();
    renderPage(<ToastProvider><ProviderScheduleDialog provider={{ id: 'u2', first_name: 'Dina', last_name: 'Doctor' }} onClose={onClose} /></ToastProvider>);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Schedule — Dina Doctor');
    expect(await within(dialog).findByDisplayValue('09:00')).toBeInTheDocument();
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
    await within(dialog).findByDisplayValue('09:00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('The schedule must fall within the branch working hours')).toBeInTheDocument();
  });
});
