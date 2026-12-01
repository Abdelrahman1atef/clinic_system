import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BillAlertsProvider } from '../../../components/billing/BillAlerts';
import { BillsToCollect } from '../../../components/dashboard/BillsToCollect';
import * as billingApi from '../../../api/billing';
import * as callSound from '../../../components/appointments/callSound';
import { setPreferenceLocally } from '../../../preferences/store';
import { renderPage } from '../../render';
import { adminUser, doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/billing')>()), toCollect: vi.fn() }));
vi.mock('../../../components/billing/PaymentDialog', () => ({
  default: ({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) => (
    <div role="dialog" aria-label="payment dialog">
      <span>paying {invoiceId}</span>
      <button onClick={onClose}>close</button>
    </div>
  ),
}));
vi.mock('../../../components/appointments/callSound', () => ({ playChime: vi.fn(), unlockSound: vi.fn(), noteInteraction: vi.fn(), hasInteracted: () => true }));

const deskPermissions = [...adminUser.permissions, 'invoices:read', 'payments:read', 'payments:create'];
const deskUser = { ...adminUser, permissions: deskPermissions, scopes: Object.fromEntries(deskPermissions.map((p) => [p, 'all'])) };

const row = (id: string, name: string, balance = '350.00', over: Partial<billingApi.ToCollectRow> = {}): billingApi.ToCollectRow => ({
  id,
  invoice_number: null,
  status: 'draft',
  source: 'visit',
  draft_sent: true,
  created_at: '2026-10-30T08:00:00.000Z',
  sent_at: '2026-10-30T08:00:00.000Z',
  patient: { id: `p-${id}`, name, name_ar: null, patient_number: `P-${id}` },
  doctor: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  patient_balance: balance,
  ...over,
});

const page = (items: billingApi.ToCollectRow[], count = items.length): billingApi.ToCollectPage => ({ items, count, skip: 0, take: 5, currency: 'SAR', latest: null });

const Harness = () => (
  <BillAlertsProvider>
    <BillsToCollect />
  </BillAlertsProvider>
);

const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
};

/** 060 (MVP v1.60 §12 rule 40; spec US1, US2, FR-004, FR-005): the desk's card, pop-up and chime. */
describe('bills to collect — card, pop-up and chime (060)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(billingApi.toCollect).mockReset();
    vi.mocked(callSound.playChime).mockReset();
    setPreferenceLocally('bill_alert_sound', true);
  });
  afterEach(() => vi.useRealTimers());

  it('lists the bills with patient, file number, doctor and amount and offers Show all above five', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(page([row('a', 'Sara Ali')], 8));
    renderPage(<Harness />, { user: deskUser });
    expect(await screen.findByText('Bills to collect (8)')).toBeInTheDocument();
    expect(screen.getByText(/Sara Ali/)).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'P-a' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Dina Doctor' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '350.00 SAR' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Take payment' })).toHaveAttribute('href', '/billing/invoices/a');
    expect(screen.getByRole('link', { name: 'Show all (8)' })).toHaveAttribute('href', '/billing/invoices?view=to-collect');
  });

  it('says so when there is nothing to collect', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(page([]));
    renderPage(<Harness />, { user: deskUser });
    expect(await screen.findByText('Nothing to collect right now.')).toBeInTheDocument();
  });

  it('is absent, and asks nothing, for a user without Payments Create (the doctor)', async () => {
    renderPage(<Harness />, { user: doctorUser });
    await tick();
    expect(billingApi.toCollect).not.toHaveBeenCalled();
    expect(screen.queryByText(/Bills to collect/)).toBeNull();
  });

  it('the first answer is silent; a new bill at the next poll shows a pop-up with Take payment and chimes once', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(page([row('a', 'Sara Ali')]));
    renderPage(<Harness />, { user: deskUser });
    await screen.findByText('Bills to collect (1)');
    expect(callSound.playChime).not.toHaveBeenCalled();

    vi.mocked(billingApi.toCollect).mockResolvedValue(page([row('b', 'Omar Hassan', '120.00'), row('a', 'Sara Ali')]));
    await tick();
    expect(await screen.findByText('New bill: Omar Hassan — 120.00 SAR · Dina Doctor')).toBeInTheDocument();
    expect(callSound.playChime).toHaveBeenCalledTimes(1);

    await tick();
    expect(callSound.playChime).toHaveBeenCalledTimes(1);
  });

  it('with Bill alert sound off the pop-up shows without the chime', async () => {
      vi.mocked(billingApi.toCollect).mockResolvedValue(page([row('a', 'Sara Ali')]));
    renderPage(<Harness />, { user: { ...deskUser, preferences: { ...deskUser.preferences, bill_alert_sound: false } } });
    await screen.findByText('Bills to collect (1)');
    vi.mocked(billingApi.toCollect).mockResolvedValue(page([row('b', 'Omar Hassan'), row('a', 'Sara Ali')]));
    await tick();
    expect(await screen.findByText(/New bill: Omar Hassan/)).toBeInTheDocument();
    expect(callSound.playChime).not.toHaveBeenCalled();
  });

  it('Take payment on an issued bill opens the payment dialog; on a sent draft it opens the invoice page', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(
      page([row('d', 'Draft Patient'), row('i', 'Issued Patient', '80.00', { status: 'issued', invoice_number: 'INV-2026-00001', draft_sent: false, source: 'check_in' })]),
    );
    renderPage(<Harness />, { user: deskUser });
    await screen.findByText('Bills to collect (2)');
    const rows = screen.getAllByTestId('bill-row');
    expect(within(rows[0]).queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: 'Take payment' })).toHaveAttribute('href', '/billing/invoices/d');
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(within(rows[1]).getByRole('button', { name: 'Take payment' }));
    expect(await screen.findByText('paying i')).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(billingApi.toCollect).mockResolvedValue(page([row('a', 'Sara Ali')]));
    renderPage(<Harness />, { user: deskUser });
    expect(await screen.findByText('فواتير للتحصيل (1)')).toBeInTheDocument();
  });
});
