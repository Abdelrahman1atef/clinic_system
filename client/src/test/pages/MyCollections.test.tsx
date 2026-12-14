import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MyCollections from '../../pages/MyCollections';
import * as billingApi from '../../api/billing';
import * as cashApi from '../../api/cash-counts';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';
import { localToday } from '../../utils/date';
import * as slip from '../../reports/CollectionsSlipReport';
import * as reportEventsApi from '../../api/report-events';
import { ApiError } from '../../api/client';
import { printPdf } from '../../components/billing/reportHeaders';

vi.mock('../../api/cash-counts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/cash-counts')>()),
  cashCountsApi: { position: vi.fn(), list: vi.fn(), get: vi.fn(), count: vi.fn(), review: vi.fn(), void: vi.fn() },
}));
vi.mock('../../api/report-events');
vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), collections: vi.fn() }));
// The slip itself is built by react-pdf in a lazy chunk; here only what the page hands it is checked.
vi.mock('../../reports/CollectionsSlipReport', () => ({ buildCollectionsSlipBlob: vi.fn(async () => new Blob(['%PDF'])) }));
vi.mock('../../components/billing/reportHeaders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/billing/reportHeaders')>()),
  loadOrganizationHeader: vi.fn(async () => null),
  printPdf: vi.fn(async (build: () => Promise<Blob>) => {
    await build();
  }),
}));

const row =(over: Partial<billingApi.CollectionRow> = {}): billingApi.CollectionRow => ({
  id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', amount: '30.00', payment_method: 'cash', reference_number: null, refund_reason: null,
  recorded_at: `${localToday()}T06:15:00.000Z`, recorded_time: '09:15', recorded_date: localToday(), payment_date: localToday(), back_dated: false,
  invoice: { id: 'i1', invoice_number: 'INV-2026-00001' }, patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-1' }, refund_of: null,
  ...over,
});

const data = (over: Partial<billingApi.Collections> = {}): billingApi.Collections => ({
  date: localToday(),
  from: localToday(),
  to: localToday(),
  by_day: [{ date: localToday(), received: '60.00', refunded: '5.00', net: '55.00', cash_to_hand_over: '35.00', count: 4 }],
  branch: { id: 'br1', name: 'Main', name_ar: 'الرئيسي' },
  cashier: { id: 'u1', name: 'Admin User', name_ar: null, employee_number: 'R-07' },
  currency: 'SAR',
  by_method: [
    { method: 'card', received: '20.00', refunded: '0.00', net: '20.00', count: 1 },
    { method: 'cash', received: '40.00', refunded: '5.00', net: '35.00', count: 3 },
  ],
  cash_to_hand_over: '35.00',
  total_received: '60.00',
  total_refunded: '5.00',
  net: '55.00',
  payment_count: 3,
  refund_count: 1,
  invoice_count: 2,
  payments: [
    row(),
    row({ id: 'pay2', payment_number: 'PAY-00002', amount: '20.00', payment_method: 'card', recorded_time: '10:00' }),
    row({ id: 'pay3', payment_number: 'PAY-00003', amount: '10.00', recorded_time: '11:30', payment_date: '2026-01-02', back_dated: true, invoice: { id: 'i2', invoice_number: 'INV-2026-00002' } }),
  ],
  refunds: [row({ id: 'ref1', payment_number: 'PAY-00004', kind: 'refund', amount: '5.00', recorded_time: '12:00', refund_of: { id: 'pay1', payment_number: 'PAY-00001' } })],
  generated_at: new Date().toISOString(),
  ...over,
});

/** A Receptionist: Payments Read (a) — her own collections. */
const desk = {
  ...adminUser,
  roles: ['receptionist'],
  permissions: ['invoices:read', 'invoices:create', 'payments:read', 'payments:create'],
  scopes: { 'invoices:read': 'all', 'invoices:create': 'all', 'payments:read': 'own', 'payments:create': 'all' } as Record<string, string> | undefined,
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};

const render = (route = '/billing/collections', user = desk) =>
  renderPage(<MyCollections />, { route, path: '/billing/collections', user: user as unknown as typeof adminUser });

/** 050 (MVP v1.48 §12 rule 37, US2, US5): *My collections* — today's own collections by the recorded time, and the hand-over slip. */
describe('<MyCollections>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(billingApi.collections).mockReset().mockResolvedValue(data());
    vi.mocked(slip.buildCollectionsSlipBlob).mockClear();
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
    vi.mocked(printPdf).mockClear();
  });

  it('opens on today in the active branch: title, totals, cash to hand over, by method and her rows', async () => {
    render();
    expect(await screen.findByText('PAY-00001')).toBeInTheDocument();
    expect(billingApi.collections).toHaveBeenCalledWith({ date: localToday(), branch_id: 'br1', received_by: undefined });
    expect(screen.getByRole('heading', { level: 1, name: /My collections/ })).toBeInTheDocument();
    expect(screen.getByText('Cash to hand over').parentElement).toHaveTextContent(/35\.00/);
    expect(screen.getByText('On 2 invoices')).toBeInTheDocument();
    const cash = screen.getAllByText('Cash').map((el) => el.closest('tr')).find((tr) => tr && within(tr).queryByText('3'));
    expect(cash).toBeTruthy();
    expect(within(screen.getByText('PAY-00001').closest('tr') as HTMLElement).getByRole('link', { name: 'INV-2026-00001' })).toHaveAttribute('href', '/billing/invoices/i1');
    // The refund is listed apart, with a minus.
    const refundRow = screen.getByText('PAY-00004').closest('tr') as HTMLElement;
    expect(within(refundRow).getByText(/^-/)).toHaveTextContent(/5\.00/);
  });

  it('marks a row whose payment date differs from the day it was recorded (Dated …)', async () => {
    render();
    const dated = (await screen.findByText('PAY-00003')).closest('tr') as HTMLElement;
    expect(within(dated).getByText('Dated 2026-01-02')).toBeInTheDocument();
    expect(within(screen.getByText('PAY-00001').closest('tr') as HTMLElement).queryByText(/^Dated/)).toBeNull();
  });

  it('a day with nothing recorded shows the empty state, and the slip still prints', async () => {
    vi.mocked(billingApi.collections).mockResolvedValue(
      data({ by_method: [], payments: [], refunds: [], total_received: '0.00', total_refunded: '0.00', net: '0.00', cash_to_hand_over: '0.00', invoice_count: 0, payment_count: 0, refund_count: 0 })
    );
    render();
    expect((await screen.findAllByText('Nothing recorded on this day')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Print hand-over slip' })).toBeEnabled();
  });

  it('Print hand-over slip builds the slip of what is shown, in one click', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('PAY-00001');
    const beforePrint = Date.now();
    await u.click(screen.getByRole('button', { name: 'Print hand-over slip' }));
    await waitFor(() => expect(slip.buildCollectionsSlipBlob).toHaveBeenCalledTimes(1));
    const props = vi.mocked(slip.buildCollectionsSlipBlob).mock.calls[0][0];
    expect(props).toMatchObject({ rtl: false, language: 'en' });
    expect(props.collections.payments.map((p) => p.id)).toEqual(['pay1', 'pay2', 'pay3']);
    expect(props.collections.cash_to_hand_over).toBe('35.00');
    const printedAt = Date.parse(props.printedAt);
    expect(Number.isNaN(printedAt)).toBe(false);
    expect(printedAt).toBeGreaterThanOrEqual(beforePrint);
    expect(printedAt).toBeLessThanOrEqual(Date.now());
  });

  // 062 (FR-052): the slip is a business document - its print is recorded (no patient) before the print starts.
  it('records the collections_slip report event before printing the slip', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('PAY-00001');
    await u.click(screen.getByRole('button', { name: 'Print hand-over slip' }));
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'collections_slip', format: 'pdf' });
    expect(vi.mocked(reportEventsApi.recordReportEvent).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(printPdf).mock.invocationCallOrder[0]);
  });

  it('shows the error with its reference when the slip cannot be printed', async () => {
    const u = userEvent.setup();
    vi.mocked(printPdf).mockRejectedValueOnce(new ApiError(500, 'boom', {}, undefined, 'ref-slip'));
    render();
    await screen.findByText('PAY-00001');
    await u.click(screen.getByRole('button', { name: 'Print hand-over slip' }));
    expect(await screen.findByText(/Could not produce the report \(ref-slip\)/)).toBeInTheDocument();
  });

  it('changing the day reads again: an earlier From reads the period up to To', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('PAY-00001');
    const from = screen.getByLabelText('From');
    await u.clear(from);
    await u.type(from, '2026-01-02');
    await waitFor(() => expect(billingApi.collections).toHaveBeenLastCalledWith({ from: '2026-01-02', to: localToday(), branch_id: 'br1', received_by: undefined }));
  });

  // Clinic feedback 2026-10-30 (MVP v1.53 §12 rule 37): the desk views and prints a period from one day to another.
  it('a period (?from=&to=) shows a line per day, dates the rows and prints the period on the slip', async () => {
    const u = userEvent.setup();
    vi.mocked(billingApi.collections).mockResolvedValue(
      data({
        date: '2026-10-01', from: '2026-10-01', to: '2026-10-03',
        by_day: [
          { date: '2026-10-01', received: '30.00', refunded: '0.00', net: '30.00', cash_to_hand_over: '30.00', count: 1 },
          { date: '2026-10-03', received: '30.00', refunded: '5.00', net: '25.00', cash_to_hand_over: '5.00', count: 3 },
        ],
        payments: [row({ recorded_date: '2026-10-01' })],
        refunds: [],
      })
    );
    render('/billing/collections?from=2026-10-01&to=2026-10-03');
    await waitFor(() => expect(billingApi.collections).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-03', branch_id: 'br1', received_by: undefined }));
    const byDay = (await screen.findByRole('heading', { name: 'By day' })).closest('section') as HTMLElement;
    expect(within(byDay).getByText('2026-10-03')).toBeInTheDocument();
    expect(screen.getByText(/2026-10-01 09:15/)).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toHaveValue('2026-10-03');
    await u.click(screen.getByRole('button', { name: 'Print hand-over slip' }));
    await waitFor(() => expect(slip.buildCollectionsSlipBlob).toHaveBeenCalled());
    expect(vi.mocked(slip.buildCollectionsSlipBlob).mock.calls.at(-1)?.[0].collections).toMatchObject({ from: '2026-10-01', to: '2026-10-03' });
  });

  it('opens one person\'s collections from the cash summary (?received_by=&date=&branch_id=), titled with their name', async () => {
    const north = '22222222-2222-4222-8222-222222222222';
    const aya = '33333333-3333-4333-8333-333333333333';
    vi.mocked(billingApi.collections).mockResolvedValue(data({ cashier: { id: aya, name: 'Aya Desk', name_ar: null, employee_number: null } }));
    render(`/billing/collections?received_by=${aya}&date=2026-09-03&branch_id=${north}`, { ...desk, roles: ['accountant'], scopes: { ...desk.scopes, 'payments:read': 'all' } });
    await waitFor(() => expect(billingApi.collections).toHaveBeenCalledWith({ date: '2026-09-03', branch_id: north, received_by: aya }));
    expect(await screen.findByRole('heading', { level: 1, name: /Collections — Aya Desk/ })).toBeInTheDocument();
  });

  it('shows the server\'s refusal (a colleague\'s collections under (a) answer 403)', async () => {
    vi.mocked(billingApi.collections).mockRejectedValue(makeApiError(403, 'You do not have permission to perform this action'));
    render(`/billing/collections?received_by=33333333-3333-4333-8333-333333333333`);
    expect(await screen.findByText('You do not have permission to perform this action')).toBeInTheDocument();
    expect(screen.queryByText('PAY-00001')).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('heading', { level: 1, name: /تحصيلاتي/ })).toBeInTheDocument();
    expect(screen.getByText('النقد المطلوب تسليمه')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'طباعة إيصال التسليم' })).toBeInTheDocument();
    expect(screen.getAllByText('سارة علي').length).toBeGreaterThan(0);
  });

  // v1.63.13 (MVP §12 rule 47): a shortage is never kept from the person it is recorded against.
  it('shows the latest three cash counts with their result when they hold cash_counts:read, and nothing without it', async () => {
    const mine = (over: Partial<cashApi.CashCount>): cashApi.CashCount => ({
      id: 'c1', branch: { id: 'br1', name: 'Main', name_ar: null }, cashier: { id: 'u1', name: 'Admin User', name_ar: null }, counted_by: { id: 'u9', name: 'Aya Accounts', name_ar: null },
      counted_at: '2026-11-02T10:00:00.000Z', period_from: null, is_baseline: false, state: 'open', opening_amount: '0.00', cash_received: '100.00', cash_refunded: '0.00', expected_amount: '100.00',
      counted_amount: '95.00', handed_over_amount: '0.00', float_amount: '95.00', difference: '-5.00', note: null, resolution: null, voided: null, created_at: '2026-11-02T10:00:00.000Z', ...over,
    });
    vi.mocked(cashApi.cashCountsApi.list).mockReset().mockResolvedValue({
      items: [mine({}), mine({ id: 'c2', state: 'balanced', difference: '0.00', counted_amount: '100.00' })], total: 2, skip: 0, take: 3,
    });
    const u = { ...desk, permissions: [...desk.permissions, 'cash_counts:read'], scopes: { ...desk.scopes, 'cash_counts:read': 'own' } };
    const { unmount } = render('/billing/collections', u);
    expect(await screen.findByText('Latest cash counts')).toBeInTheDocument();
    expect(cashApi.cashCountsApi.list).toHaveBeenCalledWith({ cashier_id: 'u1', take: 3 });
    expect(await screen.findByText(/Shortage/)).toHaveTextContent(/5\.00/);
    expect(screen.getAllByText('Balanced').length).toBeGreaterThan(0);
    unmount();

    vi.mocked(cashApi.cashCountsApi.list).mockClear();
    render();
    await screen.findByText('PAY-00001');
    expect(screen.queryByText('Latest cash counts')).toBeNull();
    expect(cashApi.cashCountsApi.list).not.toHaveBeenCalled();
  });

  it('is in the sidebar below full Payments Read only: My collections, one click', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/collections');
    expect(item).toMatchObject({ labelKey: 'nav.my_collections', permissions: ['payments:read'], narrowScope: true });
  });
});
