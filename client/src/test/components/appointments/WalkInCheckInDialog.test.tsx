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

vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/patients')>()), search: vi.fn() }));
vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  nextAvailable: vi.fn(),
  walkIn: vi.fn(),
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
    vi.mocked(appointmentsApi.nextAvailable).mockReset().mockResolvedValue(null);
    vi.mocked(appointmentsApi.walkIn).mockReset().mockResolvedValue({ id: 'a9', status: 'checked_in', warnings: [] } as never);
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

  it('books, checks in, prepares the check-in invoice and hands it to the payment — never looking for a free slot (owner 2026-10-23)', async () => {
    const user = userEvent.setup();
    const onPay = vi.fn();
    const onDone = vi.fn();
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={onDone} onPay={onPay} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await screen.findByRole('checkbox', { name: 'Take the consultation fee now' });
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a9'));
    expect(appointmentsApi.walkIn).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', provider_id: 'd1' }));
    // MVP v1.37 §8 rule 23: no slot search — a doctor with no free time today (here: none at all) still takes the walk-in.
    expect(appointmentsApi.nextAvailable).not.toHaveBeenCalled();
    expect(onPay).toHaveBeenCalledWith(invoice, expect.objectContaining({ id: 'a9' }));
    expect(onDone).toHaveBeenCalled();
  });

  it('prepares no invoice when the box is cleared or without the payment grants', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await user.click(await screen.findByRole('checkbox', { name: 'Take the consultation fee now' }));
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.walkIn).toHaveBeenCalled());
    expect(appointmentsApi.checkInInvoice).not.toHaveBeenCalled();
    unmount();

    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: grants([]) as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    expect(screen.queryByRole('checkbox', { name: 'Take the consultation fee now' })).toBeNull();
  });

  it('opens the invoice review for a zero-fee follow-up', async () => {
    const user = userEvent.setup();
    const onPay = vi.fn();
    const appointment = { id: 'a9', status: 'checked_in', ticket_number: 12, room: { name: 'Room 1' } };
    vi.mocked(appointmentsApi.walkIn).mockResolvedValue(appointment as never);
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({
      category: 'follow_up', anchor: null, follow_ups_since: 1, last_follow_up_date: null, window_days: 14, consultation_fee: '0.00',
    });
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={onPay} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    expect(await screen.findByTestId('walk-in-fee')).toHaveTextContent('0.00');
    expect(screen.getByRole('checkbox', { name: 'Prepare the invoice now' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(onPay).toHaveBeenCalledWith(invoice, appointment));
    expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a9');
  });

  // #533 (owner 2026-12-23): a free follow-up records no payment, so its invoice is not a choice — and the locked box says why
  // rather than looking disabled for no reason. The invoice service refuses a past day, so an untick would lose it for good.
  it('locks Prepare the invoice now for a free follow-up, explains the lock, and prepares the invoice anyway', async () => {
    const user = userEvent.setup();
    const onPay = vi.fn();
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({
      category: 'follow_up', anchor: null, follow_ups_since: 1, last_follow_up_date: null, window_days: 14, consultation_fee: '0.00',
    });
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={onPay} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    const box = await screen.findByRole('checkbox', { name: 'Prepare the invoice now' });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(screen.getByTestId('walk-in-invoice-required')).toHaveTextContent(/not a choice/);
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a9'));
    expect(onPay).toHaveBeenCalledWith(invoice, expect.objectContaining({ id: 'a9' }));
  });

  // #533: the box stays a real choice wherever money is involved — a follow-up that carries a fee keeps the untick.
  it('leaves Take the consultation fee now a choice on a follow-up that carries a fee, and prepares no invoice when it is cleared', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({
      category: 'follow_up', anchor: null, follow_ups_since: 1, last_follow_up_date: null, window_days: 14, consultation_fee: '150.00',
    });
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    const box = await screen.findByRole('checkbox', { name: 'Take the consultation fee now' });
    expect(box).toBeChecked();
    expect(box).toBeEnabled();
    expect(screen.queryByTestId('walk-in-invoice-required')).toBeNull();
    await user.click(box);
    expect(box).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.walkIn).toHaveBeenCalled());
    expect(appointmentsApi.checkInInvoice).not.toHaveBeenCalled();
  });

  // 039 (MVP v1.35 §8 rule 22): while the clinic collects before the waiting room, the fee is not optional.
  it('locks Take the consultation fee now when payment comes before the waiting room, then hands the invoice to the payment', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({
      category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: '200.00', checkin_payment_required: true,
    });
    vi.mocked(appointmentsApi.walkIn).mockResolvedValue({ id: 'a9', status: 'awaiting_payment', warnings: [] } as never);
    const onPay = vi.fn();
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={onPay} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    const box = await screen.findByRole('checkbox', { name: 'Take the consultation fee now' });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(screen.getByText(/paid before the waiting room/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(onPay).toHaveBeenCalledWith(invoice, expect.objectContaining({ id: 'a9' })));
  });

  it('takes the payment whenever the check-in answers Awaiting payment, even with the box cleared', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.walkIn).mockResolvedValue({ id: 'a9', status: 'awaiting_payment', warnings: [] } as never);
    const onPay = vi.fn();
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={onPay} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await user.click(await screen.findByRole('checkbox', { name: 'Take the consultation fee now' }));
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a9'));
    expect(onPay).toHaveBeenCalledWith(invoice, expect.objectContaining({ id: 'a9' }));
  });

  it('leaves the patient at the desk for a colleague when the user cannot take payments', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.walkIn).mockResolvedValue({ id: 'a9', status: 'awaiting_payment', warnings: [] } as never);
    const onDone = vi.fn();
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={onDone} onPay={vi.fn()} />, { user: grants([]) as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ status: 'awaiting_payment' })));
    expect(appointmentsApi.checkInInvoice).not.toHaveBeenCalled();
  });

  // 049 (MVP v1.47 §8 rule 23, §5 SR5): a fee not set while the clinic collects first — said, with the way to fix it, and no Check in.
  it('says the doctor\'s fee is not set and keeps Check in off, with *Set the fee* for who may set fees', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({
      category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: null, checkin_payment_required: true,
    });
    const manager = grants(['invoices:create', 'payments:create', 'billing_settings:write']);
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: manager as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    expect(await screen.findByText(/Dina Doctor's consultation fee is not set/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set the fee' })).toHaveAttribute('href', '/admin/billing?provider=d1');
    expect(screen.getByRole('button', { name: 'Check in' })).toBeDisabled();
    expect(appointmentsApi.walkIn).not.toHaveBeenCalled();
  });

  it('tells a receptionist who cannot set fees to ask an owner or an admin', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.visitCategory).mockResolvedValue({
      category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14, consultation_fee: null, checkin_payment_required: true,
    });
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} onPay={vi.fn()} />, { user: desk as typeof adminUser });
    await chooseDoctor(user, 'Dina Doctor');
    expect(await screen.findByText('Ask an owner or an admin to set it.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Set the fee' })).not.toBeInTheDocument();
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
