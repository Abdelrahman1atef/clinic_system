import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Today from '../../../pages/Today';
import * as appointmentsApi from '../../../api/appointments';
import * as invoicesApi from '../../../api/invoices';
import { renderPage } from '../../render';
import { adminUser, doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/appointments')>()),
  today: vi.fn(),
  get: vi.fn(),
  checkIn: vi.fn(),
  checkInInvoice: vi.fn(),
  admitUnpaid: vi.fn(),
  noShow: vi.fn(),
}));
vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

type Card = appointmentsApi.TodayCard;

const card = (id: string, extra: Partial<Card> & { status?: Card['appointment']['status'] } = {}): Card => ({
  appointment: {
    id, appointment_number: `APT-${id}`, status: extra.status ?? 'awaiting_payment', start_time: '09:00', end_time: '09:30', type: 'new',
    check_in_time: (extra.status ?? 'awaiting_payment') === 'awaiting_payment' ? new Date(Date.now() - 5 * 60_000).toISOString() : null,
  },
  patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: null,
  has_intake: false,
  ...extra,
});

const board = (cards: Card[]): appointmentsApi.TodayData => ({ date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], cards });

const withGrants = (base: typeof adminUser, grants: string[]) => ({
  ...base,
  permissions: [...base.permissions, ...grants],
  scopes: { ...base.scopes, ...Object.fromEntries(grants.map((g) => [g, 'all'])) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});
const desk = withGrants(adminUser, ['invoices:read', 'invoices:create', 'payments:create']);

const cardOf = async (patient: string) => within((await screen.findByRole('article', { name: new RegExp(patient) })) as HTMLElement);

const draft = {
  id: 'ci1', invoice_number: null, status: 'draft', appointment_id: 'a1', encounter: null, items: [], warnings: [],
  patient: { id: 'p-a1', name: 'Patient a1', name_ar: null, patient_number: 'P-a1' }, patient_balance: '230.00', total: '230.00', currency: 'SAR',
} as unknown as invoicesApi.Invoice;

/** 039 (MVP v1.35 §8 rule 22): payment before the waiting room — the desk's card of a patient who is paying. */
describe('<TodayCard> — 039 Awaiting payment', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset();
    vi.mocked(appointmentsApi.checkIn).mockReset().mockResolvedValue({ id: 'a1', status: 'awaiting_payment' } as never);
    vi.mocked(appointmentsApi.checkInInvoice).mockReset().mockResolvedValue({ invoice: draft, created: true });
    vi.mocked(appointmentsApi.admitUnpaid).mockReset().mockResolvedValue({ id: 'a1', status: 'checked_in' } as never);
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(draft);
  });

  it('lists the card under At the desk — awaiting payment, between Not arrived and Waiting, with the time since arrival', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1'), card('a2', { status: 'scheduled' }), card('a3', { status: 'checked_in' })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const group = await screen.findByRole('group', { name: 'At the desk — awaiting payment' });
    expect(within(group).getByRole('article', { name: /Patient a1/ })).toBeInTheDocument();
    expect(within(group).getByText('At the desk 5 min')).toBeInTheDocument();
    const names = screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'));
    expect(names.indexOf('Not arrived')).toBeLessThan(names.indexOf('At the desk — awaiting payment'));
    expect(names.indexOf('At the desk — awaiting payment')).toBeLessThan(names.indexOf('Waiting'));
  });

  it('offers Take payment, Let in without payment and No-show — never Check in or Check in and pay', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: '200.00', checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    expect(c.getByRole('button', { name: 'Let in without payment' })).toBeInTheDocument();
    expect(c.getByRole('button', { name: 'No-show' })).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Check in' })).toBeNull();
    expect(c.queryByRole('button', { name: 'Check in and pay' })).toBeNull();
  });

  it('Take payment prepares the check-in invoice when there is none and opens the payment dialog', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: '200.00', checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    await user.click((await cardOf('Patient a1')).getByRole('button', { name: 'Take payment' }));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a1'));
    expect(await screen.findByRole('dialog', { name: /payment/i })).toBeInTheDocument();
  });

  it('Take payment opens the existing check-in invoice without preparing another', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { checkin_invoice: { id: 'ci1', status: 'draft', patient_balance: '230.00' } })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getAllByRole('button', { name: 'Take payment' })).toHaveLength(1);
    await user.click(c.getByRole('button', { name: 'Take payment' }));
    expect(await screen.findByRole('dialog', { name: /payment/i })).toBeInTheDocument();
    await waitFor(() => expect(invoicesApi.get).toHaveBeenCalledWith('ci1'));
    expect(appointmentsApi.checkInInvoice).not.toHaveBeenCalled();
  });

  it('Let in without payment needs a reason, then admits the patient and reloads the board', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1')]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    await user.click((await cardOf('Patient a1')).getByRole('button', { name: 'Let in without payment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Let in without payment' });
    const letIn = within(dialog).getByRole('button', { name: 'Let in' });
    expect(letIn).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Card machine down');
    expect(letIn).toBeEnabled();
    const loads = vi.mocked(appointmentsApi.today).mock.calls.length;
    await user.click(letIn);
    await waitFor(() => expect(appointmentsApi.admitUnpaid).toHaveBeenCalledWith('a1', 'Card machine down'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Let in without payment' })).toBeNull());
    await waitFor(() => expect(vi.mocked(appointmentsApi.today).mock.calls.length).toBeGreaterThan(loads));
    expect(await screen.findByText('Patient a1 is let in without payment')).toBeInTheDocument();
  });

  it('says a plain Check in is waiting for payment when the answer is Awaiting payment', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { status: 'scheduled', consultation_fee: '200.00' })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    await user.click((await cardOf('Patient a1')).getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Patient a1 is checked in — awaiting payment')).toBeInTheDocument();
  });

  it('Check in and pay keeps the payment dialog while the card would move to the desk; the board reloads when it closes', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today)
      .mockResolvedValueOnce(board([card('a1', { status: 'scheduled', consultation_fee: '200.00', checkin_invoice: null })]))
      .mockResolvedValue(board([card('a1', { consultation_fee: '200.00', checkin_invoice: { id: 'ci1', status: 'draft', patient_balance: '230.00' } })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    await user.click((await cardOf('Patient a1')).getByRole('button', { name: 'Check in and pay' }));
    const dialog = await screen.findByRole('dialog', { name: /payment/i });
    expect(vi.mocked(appointmentsApi.today)).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getAllByRole('button', { name: /close|cancel/i })[0]);
    expect(await screen.findByRole('group', { name: 'At the desk — awaiting payment' })).toBeInTheDocument();
  });

  it('shows the doctor the card at the desk without payment or visit actions', async () => {
    const doctor = withGrants(doctorUser as typeof adminUser, ['invoices:read']);
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { checkin_invoice: { id: 'ci1', status: 'issued' } })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: doctor as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByText('To pay')).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(c.queryByRole('button', { name: 'Start visit' })).toBeNull();
  });

  it('shows the Arabic group', async () => {
    await switchLanguage('ar');
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1')]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    expect(await screen.findByRole('group', { name: 'عند الاستقبال — بانتظار الدفع' })).toBeInTheDocument();
  });
});
