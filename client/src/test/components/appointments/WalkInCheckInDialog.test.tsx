import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WalkInCheckInDialog } from '../../../components/appointments/WalkInCheckInDialog';
import * as appointmentsApi from '../../../api/appointments';
import * as providersApi from '../../../api/providers';
import * as patientsApi from '../../../api/patients';
import { adminUser } from '../../mocks/api';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/patients')>()), search: vi.fn() }));
vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  nextAvailable: vi.fn(),
  book: vi.fn(),
  checkIn: vi.fn(),
  checkInInvoice: vi.fn(),
  visitCategory: vi.fn(),
}));

const provider = (id: string, first: string) => ({ id, first_name: first, last_name: 'Doctor', first_name_ar: null, last_name_ar: null }) as unknown as providersApi.Provider;
const grants = (list: string[]) => ({
  ...adminUser,
  roles: ['receptionist'],
  permissions: [...adminUser.permissions, ...list],
  scopes: { ...adminUser.scopes, ...Object.fromEntries(list.map((g) => [g, 'all'])) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});
const desk = grants(['invoices:create', 'payments:create']);
const invoice = { id: 'ci1', status: 'draft', patient_balance: '230.00' };

const chooseDoctor = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  const select = await screen.findByRole('combobox', { name: 'Provider' });
  await user.selectOptions(select, screen.getByRole('option', { name }));
};

/** 037 (MVP v1.33 §8 rule 21; contracts/ui.md *Walk-in dialog*): the walk-in with the consultation fee taken at once. */
describe('<WalkInCheckInDialog> — 037', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([provider('d1', 'Dina'), provider('d2', 'Omar')]);
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue({ category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: '200.00' });
    vi.mocked(appointmentsApi.nextAvailable).mockReset().mockResolvedValue({ date: localToday(), start_time: '10:00', duration: 30 } as never);
    vi.mocked(appointmentsApi.book).mockReset().mockResolvedValue({ id: 'a9' } as never);
    vi.mocked(appointmentsApi.checkIn).mockReset().mockResolvedValue({ id: 'a9', status: 'checked_in' } as never);
    vi.mocked(appointmentsApi.checkInInvoice).mockReset().mockResolvedValue({ invoice: invoice as never, created: true });
    vi.mocked(patientsApi.search).mockReset().mockResolvedValue([{ id: 'p7', first_name: 'Walk', last_name: 'In', patient_number: 'P-7' } as never]);
  });

  it('chooses no doctor among several, then shows the fee with Take the consultation fee now ticked', async () => {
    const user = userEvent.setup();
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    expect(await screen.findByRole('combobox', { name: 'Provider' })).toHaveValue('');
    await chooseDoctor(user, 'Dina Doctor');
    expect(await screen.findByText(/200\.00/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Take the consultation fee now' })).toBeChecked();
    expect(appointmentsApi.visitCategory).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'd1' }));
  });

  it('books, checks in, prepares the check-in invoice and hands it to the payment', async () => {
    const user = userEvent.setup();
    const onPay = vi.fn();
    const onDone = vi.fn();
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={onDone} onPay={onPay} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await screen.findByRole('checkbox', { name: 'Take the consultation fee now' });
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a9'));
    expect(appointmentsApi.book).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'd1', source: 'walk_in' }));
    expect(onPay).toHaveBeenCalledWith(invoice);
    expect(onDone).toHaveBeenCalled();
  });

  it('prepares no invoice when the box is cleared, when the fee is 0, or without the payment grants', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await user.click(await screen.findByRole('checkbox', { name: 'Take the consultation fee now' }));
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenCalled());
    expect(appointmentsApi.checkInInvoice).not.toHaveBeenCalled();
    unmount();

    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({ category: 'follow_up', anchor: null, follow_ups_since: 1, last_follow_up_date: null, window_days: 14, consultation_fee: '0.00' });
    const second = renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenCalled());
    expect(screen.queryByRole('checkbox', { name: 'Take the consultation fee now' })).toBeNull();
    second.unmount();

    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: grants([]) as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    expect(screen.queryByRole('checkbox', { name: 'Take the consultation fee now' })).toBeNull();
  });

  it('starts with the patient search when no patient is given', async () => {
    const user = userEvent.setup();
    renderPage(<WalkInCheckInDialog open onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    await user.type(await screen.findByRole('searchbox', { name: /search/i }), 'Walk');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('option', { name: /Walk In/ }));
    await chooseDoctor(user, 'Dina Doctor');
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p7' })));
  });
});
