import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Today from '../../../pages/Today';
import * as appointmentsApi from '../../../api/appointments';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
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
  call: vi.fn(),
}));
vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

type Card = appointmentsApi.TodayCard;

const card = (id: string, extra: Partial<Card> & { status?: Card['appointment']['status'] } = {}): Card => ({
  appointment: { id, appointment_number: `APT-${id}`, status: extra.status ?? 'scheduled', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null },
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

/** 037 (MVP v1.33 §8 rule 21, §12 rule 28; contracts/ui.md *Today card*): the consultation paid at reception. */
describe('<TodayCard> — 037 Check in and pay', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset();
    vi.mocked(appointmentsApi.checkIn).mockReset().mockResolvedValue({} as never);
    vi.mocked(appointmentsApi.checkInInvoice).mockReset().mockResolvedValue({ invoice: draft, created: true });
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(draft);
  });

  it('offers Check in and pay when the fee is above 0: check-in, the check-in invoice and the payment dialog', async () => {
    const user = userEvent.setup();
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: '200.00', checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByRole('button', { name: 'Check in' })).toBeInTheDocument();
    await user.click(c.getByRole('button', { name: 'Check in and pay' }));
    await waitFor(() => expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect(appointmentsApi.checkInInvoice).toHaveBeenCalledWith('a1'));
    expect(await screen.findByRole('dialog', { name: /payment/i })).toBeInTheDocument();
  });

  it('reviews and issues a zero-fee follow-up without recording a payment', async () => {
    const user = userEvent.setup();
    const free = { ...draft, patient_balance: '0.00', total: '0.00' };
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', {
      visit_category: 'follow_up', consultation_fee: '0.00', checkin_invoice: null,
    })]));
    vi.mocked(appointmentsApi.checkInInvoice).mockResolvedValue({ invoice: free, created: true });
    vi.mocked(invoicesApi.get).mockResolvedValue(free);
    vi.mocked(invoicesApi.issue).mockResolvedValue({ ...free, status: 'paid', invoice_number: 'INV-001' });
    vi.mocked(paymentsApi.create).mockClear();
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    await user.click((await cardOf('Patient a1')).getByRole('button', { name: 'Check in and invoice' }));
    expect(await screen.findByTestId('payment-review')).toHaveTextContent('0.00');
    await user.click(screen.getByRole('button', { name: 'Issue invoice' }));
    expect(await screen.findByText(/nothing is due/i)).toBeInTheDocument();
    expect(invoicesApi.issue).toHaveBeenCalledWith('ci1');
    expect(paymentsApi.create).not.toHaveBeenCalled();
  });

  it.each([
    ['the fee is 0', { consultation_fee: '0.00' }, desk],
    ['the user cannot take payments', { consultation_fee: '200.00' }, withGrants(adminUser, ['invoices:read', 'invoices:create'])],
    ['the user cannot invoice', { consultation_fee: '200.00' }, withGrants(adminUser, ['invoices:read', 'payments:create'])],
  ])('offers only Check in when %s', async (_label, extra, user) => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', extra)]));
    renderPage(<Today />, { route: '/today', path: '/today', user: user as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByRole('button', { name: 'Check in' })).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Check in and pay' })).toBeNull();
  });

  it('shows the check-in invoice as a chip and offers Take payment for a draft or a part-paid one', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(
      board([
        card('a1', { status: 'checked_in', checkin_invoice: { id: 'ci1', status: 'draft', patient_balance: '230.00' } }),
        card('a2', { status: 'checked_in', checkin_invoice: { id: 'ci2', status: 'partially_paid', patient_balance: '30.00' } }),
        card('a3', { status: 'checked_in', checkin_invoice: { id: 'ci3', status: 'issued', patient_balance: '230.00' } }),
        card('a4', { status: 'checked_in', checkin_invoice: { id: 'ci4', status: 'paid', patient_balance: '0.00' } }),
        card('a5', { status: 'checked_in', checkin_invoice: { id: 'ci5', status: 'draft', patient_balance: '0.00' } }),
      ])
    );
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const draftCard = await cardOf('Patient a1');
    expect(draftCard.getByText('Draft')).toBeInTheDocument();
    expect(draftCard.getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    const part = await cardOf('Patient a2');
    expect(part.getByText('Part paid')).toBeInTheDocument();
    expect(part.getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    expect((await cardOf('Patient a3')).getByText('To pay')).toBeInTheDocument();
    const paid = await cardOf('Patient a4');
    expect(paid.getByText('Paid')).toBeInTheDocument();
    expect(paid.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect((await cardOf('Patient a5')).getByRole('button', { name: 'Issue invoice' })).toBeInTheDocument();
  });

  it('shows the doctor the chip only', async () => {
    const doctor = withGrants(doctorUser as typeof adminUser, ['invoices:read']);
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { status: 'checked_in', checkin_invoice: { id: 'ci1', status: 'paid' } })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: doctor as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByText('Paid')).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(c.queryByRole('button', { name: 'Check in and pay' })).toBeNull();
  });

  it('041: Call patient on a waiting card marks the call; the card then shows its ticket and Called hh:mm', async () => {
    const user = userEvent.setup();
    const waiting = card('a1', { status: 'checked_in' });
    waiting.appointment = { ...waiting.appointment, check_in_time: new Date().toISOString(), ticket_number: 7 };
    vi.mocked(appointmentsApi.today)
      .mockResolvedValueOnce(board([waiting]))
      .mockResolvedValue(board([{ ...waiting, appointment: { ...waiting.appointment, called_at: new Date().toISOString(), call_count: 1 } }]));
    vi.mocked(appointmentsApi.call).mockReset().mockResolvedValue({} as never);
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    const c = await cardOf('Patient a1');
    expect(c.getByText('7')).toBeInTheDocument();
    await user.click(c.getByRole('button', { name: 'Call patient' }));
    await waitFor(() => expect(appointmentsApi.call).toHaveBeenCalledWith('a1'));
    expect(await (await cardOf('Patient a1')).findByText(/^Called /)).toBeInTheDocument();
  });
});
