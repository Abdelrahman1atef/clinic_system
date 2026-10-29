import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Payments from '../../pages/Payments';
import * as paymentsApi from '../../api/payments';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';

import { NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/payments')>()), list: vi.fn() }));
vi.mock('../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/patients')>()), search: vi.fn() }));

const row = (over: Partial<paymentsApi.PaymentRow> = {}): paymentsApi.PaymentRow => ({
  id: 'pay1', invoice_id: 'inv1', patient_id: 'p1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '115.00', payment_method: 'cash',
  payment_date: '2026-10-07', reference_number: null, notes: null, refund_reason: null, status: 'completed', received_by: 'u3', created_at: '2026-10-07T08:00:00.000Z',
  invoice_number: 'INV-2026-00001', invoice_status: 'paid', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  received_by_user: { id: 'u3', name: 'Rana Reception', name_ar: null }, refunded: '0.00', ...over,
});

const accounts = { ...adminUser, permissions: [...adminUser.permissions, 'payments:read'], scopes: { ...adminUser.scopes, 'payments:read': 'all' }, organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };

const Where = () => <p>target {useLocation().pathname}</p>;

const renderList = () =>
  renderPage(<Payments />, { route: '/billing/payments', path: '/billing/payments', user: accounts as typeof adminUser, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

/** 022 US3 (contracts/ui.md *Payments*): the list of payments and refunds, its filters, and the way to the invoice. */
describe('<Payments>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(paymentsApi.list).mockReset().mockResolvedValue({ items: [row(), row({ id: 'pay2', payment_number: 'PAY-00002', kind: 'refund', amount: '15.00', payment_method: 'card' })], total: 2, skip: 0, take: 20 });
    vi.mocked(patientsApi.search).mockReset().mockResolvedValue([{ id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001', phone: '+966500000001' } as never]);
  });

  it('lists payments with number, date, patient, invoice, method, amount (refunds negative) and receiver', async () => {
    renderList();
    expect(await screen.findByText('PAY-00001')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(rows[0]).getByText('INV-2026-00001')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Cash')).toBeInTheDocument();
    expect(within(rows[0]).getByText(/115\.00/)).toBeInTheDocument();
    expect(within(rows[0]).getByText('Rana Reception')).toBeInTheDocument();
    expect(within(rows[1]).getByText(/^−/)).toHaveTextContent(/15\.00/);
  });

  it('filters by method and by dates, going back to the first page', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('PAY-00001');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Method' }), 'card');
    await waitFor(() => expect(paymentsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'card', skip: 0 })));
    await user.type(screen.getByLabelText('From date'), '2026-10-01');
    await waitFor(() => expect(paymentsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'card', from: '2026-10-01' })));
  });

  it('the invoice number opens the invoice', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('PAY-00001');
    await user.click(screen.getAllByRole('button', { name: 'Open invoice INV-2026-00001' })[0]);
    expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
  });

  it('shows the empty state and a failed read', async () => {
    vi.mocked(paymentsApi.list).mockResolvedValueOnce({ items: [], total: 0, skip: 0, take: 20 });
    const first = renderList();
    expect(await screen.findByText('No payments')).toBeInTheDocument();
    first.unmount();
    vi.mocked(paymentsApi.list).mockRejectedValueOnce(makeApiError(500, 'Server down'));
    renderList();
    expect(await screen.findByText('Server down')).toBeInTheDocument();
  });

  // The refund rows of a payment may sit on another page: the refundable amount comes from the server's `refunded`.
  it('Refund is pre-filled with the amount less what the server says was refunded', async () => {
    const user = userEvent.setup();
    vi.mocked(paymentsApi.list).mockResolvedValue({ items: [row({ refunded: '15.00' })], total: 1, skip: 0, take: 20 });
    const refunder = { ...accounts, permissions: [...accounts.permissions, 'payments:refund'], scopes: { ...accounts.scopes, 'payments:refund': 'all' } };
    renderPage(<Payments />, { route: '/billing/payments', path: '/billing/payments', user: refunder as typeof adminUser });
    await user.click(await screen.findByRole('button', { name: 'Refund payment PAY-00001' }));
    expect(within(await screen.findByRole('dialog', { name: 'Refund payment' })).getByLabelText(/Amount/)).toHaveValue(100);
  });

  it('offers no Refund on a payment the server reports as refunded in full', async () => {
    vi.mocked(paymentsApi.list).mockResolvedValue({ items: [row({ refunded: '115.00' })], total: 1, skip: 0, take: 20 });
    const refunder = { ...accounts, permissions: [...accounts.permissions, 'payments:refund'], scopes: { ...accounts.scopes, 'payments:refund': 'all' } };
    renderPage(<Payments />, { route: '/billing/payments', path: '/billing/payments', user: refunder as typeof adminUser });
    await screen.findByText('PAY-00001');
    expect(screen.queryByRole('button', { name: 'Refund payment PAY-00001' })).toBeNull();
  });

  it('is reachable from the sidebar: a Payments item behind payments:read at full scope (050 — the Receptionist has My collections)', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/payments');
    expect(item).toMatchObject({ labelKey: 'nav.payments', permissions: ['payments:read'], fullScope: true });
  });
});
