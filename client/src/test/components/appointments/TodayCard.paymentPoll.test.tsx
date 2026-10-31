import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Today from '../../../pages/Today';
import * as appointmentsApi from '../../../api/appointments';
import * as invoicesApi from '../../../api/invoices';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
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

/**
 * Bug D8 (2026-10-31): the payment dialog opened by *Check in and pay* closed by itself about 30 s later. The patient is checked in
 * before the dialog opens, so the board's next poll returns the card in another group; a card in a new group is a new card and
 * the dialog went with it. The board must not reload under an open payment dialog.
 */
describe('<Today> — the payment dialog survives the board poll', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(appointmentsApi.today).mockReset();
    vi.mocked(appointmentsApi.checkIn).mockReset().mockResolvedValue({} as never);
    vi.mocked(appointmentsApi.checkInInvoice).mockReset().mockResolvedValue({ invoice: draft, created: true });
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(draft);
  });
  afterEach(() => vi.useRealTimers());

  it('keeps the dialog open across a poll that moves the card to another group, and reloads once it is closed', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.mocked(appointmentsApi.today).mockResolvedValue(board([card('a1', { consultation_fee: '200.00', checkin_invoice: null })]));
    renderPage(<Today />, { route: '/today', path: '/today', user: desk as typeof adminUser });
    await user.click((await cardOf('Patient a1')).getByRole('button', { name: 'Check in and pay' }));
    expect(await screen.findByRole('dialog', { name: /payment/i })).toBeInTheDocument();

    // the server now has the patient awaiting payment: the poll moves the card to the *Awaiting payment* group
    vi.mocked(appointmentsApi.today).mockResolvedValue(
      board([card('a1', { status: 'awaiting_payment', consultation_fee: '200.00', checkin_invoice: { id: 'ci1', status: 'draft', patient_balance: '230.00' } })]),
    );
    const calls = vi.mocked(appointmentsApi.today).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });
    expect(screen.getByRole('dialog', { name: /payment/i })).toBeInTheDocument();
    expect(vi.mocked(appointmentsApi.today).mock.calls.length).toBe(calls);

    await user.click(within(screen.getByRole('dialog', { name: /payment/i })).getAllByRole('button', { name: /close|cancel/i })[0]);
    await waitFor(() => expect(vi.mocked(appointmentsApi.today).mock.calls.length).toBeGreaterThan(calls));
  });
});
