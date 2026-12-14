import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Invoice from '../../pages/Invoice';
import Payments from '../../pages/Payments';
import * as invoicesApi from '../../api/invoices';
import * as servicesApi from '../../api/services';
import * as paymentsApi from '../../api/payments';
import * as billingApi from '../../api/billing';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, receptionistUser } from '../mocks/api';

vi.mock('../../api/invoices');
vi.mock('../../api/services');
vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), settleInvoice: vi.fn() }));
vi.mock('../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/payments')>()), create: vi.fn(), list: vi.fn(), refund: vi.fn() }));
vi.mock('../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/patients')>()), search: vi.fn().mockResolvedValue([]) }));
vi.mock('../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

const payment = (over: Partial<invoicesApi.InvoicePayment> = {}): invoicesApi.InvoicePayment => ({
  id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '115.00', payment_method: 'cash', payment_date: '2026-10-07', reference_number: null,
  notes: null, refund_reason: null, status: 'completed', refunded: '0.00', balance_after: '0.00', ...over,
});

const invoice = (over: Partial<invoicesApi.Invoice> = {}): invoicesApi.Invoice =>
  ({
    id: 'inv1', invoice_number: 'INV-2026-00001', invoice_date: '2026-10-04', due_date: '2026-10-04', status: 'paid', patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' },
    encounter_id: null, treatment_plan_id: null, provider: null, insurance_company: null, file_type: 'cash', total: '115.00', patient_total: '115.00', insurer_total: '0.00',
    patient_balance: '0.00', insurer_balance: '0.00', currency: 'SAR', encounter: null, discount_pct: null, copay_pct: null, medication_copay_pct: null, coverage_expired: false,
    vat_rate: '15.00', vat_exempt_reason: 'none', discount_amount: '0.00', discount_type: null, subtotal: '100.00', tax_amount: '15.00', patient_paid: '115.00', insurer_paid: '0.00',
    credit_patient: '0.00', credit_insurer: '0.00', issued_at: '2026-10-04T08:00:00.000Z', cancelled_at: null, cancellation_reason: null, notes: null, items: [], warnings: [],
    payments: [payment()], credit_notes: [], ...over,
  }) as invoicesApi.Invoice;

const grants = (...extra: string[]) => ({
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read', 'invoices:update', 'payments:read', ...extra],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:update': 'all', 'payments:read': 'all', ...Object.fromEntries(extra.map((p) => [p, 'all'])) },
});

const renderInvoice = (user: typeof adminUser) => renderPage(<Invoice />, { route: '/billing/invoices/inv1', path: '/billing/invoices/:id', user });

/** 022 US7 (rules §6a): the refund and credit-note entry points are mounted on the invoice and on the payments list. */
describe('refund and credit note entry points', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice());
    vi.mocked(invoicesApi.outstandingFor).mockReset().mockResolvedValue({ items: [{ id: 'target1', invoice_number: 'INV-TARGET', patient_balance: '25.00' } as never], total: 1 });
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(paymentsApi.refund).mockReset().mockResolvedValue({ id: 'r1' } as paymentsApi.RecordedPayment);
    vi.mocked(billingApi.settleInvoice).mockReset().mockResolvedValue({ id: 'settlement1' });
    vi.mocked(invoicesApi.createCreditNote).mockReset().mockResolvedValue({ id: 'c1', credit_number: 'CN-2026-00001' } as invoicesApi.RecordedCreditNote);
  });

  it('the invoice offers Refund on a payment (Payments Refund) with the refundable amount, and reloads after it', async () => {
    const u = userEvent.setup();
    renderInvoice(grants('payments:refund') as typeof adminUser);
    await screen.findByText('PAY-00001');
    await u.click(screen.getByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Amount/)).toHaveValue(115);
    await u.type(within(dialog).getByLabelText(/Reason/), 'Service not given');
    await u.click(within(dialog).getByRole('button', { name: 'Refund' }));
    await waitFor(() => expect(paymentsApi.refund).toHaveBeenCalledWith('pay1', expect.objectContaining({ amount: '115.00', reason: 'Service not given', idempotency_key: expect.any(String) })));
    await waitFor(() => expect(invoicesApi.get).toHaveBeenCalledTimes(2));
  });

  it('pre-fills the refundable amount the server reports (amount less what was refunded)', async () => {
    const u = userEvent.setup();
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ payments: [payment({ refunded: '40.00' })] }));
    renderInvoice(grants('payments:refund') as typeof adminUser);
    await screen.findByText('PAY-00001');
    await u.click(screen.getByRole('button', { name: 'Refund' }));
    expect(within(await screen.findByRole('dialog')).getByLabelText(/Amount/)).toHaveValue(75);
  });

  it('sends an explicit payment error classification with the reason on a paid invoice', async () => {
    const u = userEvent.setup();
    renderInvoice(grants('payments:refund') as typeof adminUser);
    await u.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = within(await screen.findByRole('dialog'));

    await u.click(dialog.getByRole('checkbox', { name: 'Correct a payment entry error' }));
    await u.type(dialog.getByLabelText(/Reason/), 'Receipt entered twice');
    await u.click(dialog.getByRole('button', { name: 'Refund' }));

    await waitFor(() => expect(paymentsApi.refund).toHaveBeenCalledWith('pay1', {
      amount: '115.00', refund_kind: 'payment_error', reason: 'Receipt entered twice', idempotency_key: expect.any(String),
    }));
  });

  it('keeps the amount and reason when a refund would reopen debt and carries them to settlement', async () => {
    const u = userEvent.setup();
    vi.mocked(paymentsApi.refund).mockRejectedValueOnce(new ApiError(409, 'Use invoice settlement', {}, {
      code: 'billing.refund_creates_debt',
    }));
    renderInvoice(grants('payments:refund', 'invoices:discount') as typeof adminUser);
    await u.click(await screen.findByRole('button', { name: 'Refund' }));
    const refundDialog = within(await screen.findByRole('dialog'));
    const amount = refundDialog.getByLabelText(/Amount/);
    await u.clear(amount);
    await u.type(amount, '20');
    await u.type(refundDialog.getByLabelText(/Reason/), 'Treatment adjustment');
    await u.click(refundDialog.getByRole('button', { name: 'Refund' }));
    await u.click(await refundDialog.findByRole('button', { name: 'Discount after payment' }));
    const settlementDialog = within(await screen.findByRole('dialog', { name: 'Discount after payment' }));
    expect(settlementDialog.getByRole('spinbutton', { name: 'Discount' })).toHaveValue(20);
    expect(settlementDialog.getByRole('textbox', { name: 'Reason' })).toHaveValue('Treatment adjustment');
  });

  it('reuses the confirmation key when retrying the same discount and refund', async () => {
    const u = userEvent.setup();
    vi.mocked(billingApi.settleInvoice).mockRejectedValueOnce(new ApiError(503, 'Retry the same settlement'));
    renderInvoice(grants('payments:refund', 'invoices:discount') as typeof adminUser);
    await u.click(await screen.findByRole('button', { name: 'Discount after payment' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Discount after payment' }));
    await u.type(dialog.getByRole('spinbutton', { name: 'Discount' }), '20');
    await u.type(dialog.getByRole('textbox', { name: 'Reason' }), 'Treatment adjustment');
    await u.selectOptions(dialog.getByRole('combobox', { name: 'Use of patient credit' }), 'refund');
    await u.type(dialog.getByRole('spinbutton', { name: 'Refund from PAY-00001' }), '20');
    await u.click(dialog.getByRole('button', { name: 'Confirm settlement' }));
    await dialog.findByText('Retry the same settlement');
    await u.click(dialog.getByRole('button', { name: 'Confirm settlement' }));

    const confirmation = [
      'inv1', expect.any(String), { kind: 'post_payment_discount', amount: '20', reason: 'Treatment adjustment' },
      { kind: 'refund', allocations: [{ payment_id: 'pay1', amount: '20' }] },
    ];
    expect(billingApi.settleInvoice).toHaveBeenNthCalledWith(1, ...confirmation);
    expect(vi.mocked(billingApi.settleInvoice).mock.calls[1]).toEqual(vi.mocked(billingApi.settleInvoice).mock.calls[0]);
  });

  it('tells the requester that cross-visit credit is pending team consent and finance approval', async () => {
    const u = userEvent.setup();
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ patient_balance: '-30.00' }));
    vi.mocked(billingApi.settleInvoice).mockResolvedValue({ id: 'settlement1', care_financial_request: {
      id: 'credit-request1', status: 'pending', target_authorization_required: true,
    } });
    renderInvoice(grants('payments:create') as typeof adminUser);
    await u.click(await screen.findByRole('button', { name: 'Settle patient credit' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Settle patient credit' }));
    await u.selectOptions(dialog.getByRole('combobox', { name: 'Use of patient credit' }), 'apply');
    await u.selectOptions(await dialog.findByRole('combobox', { name: 'Invoice to settle' }), 'target1');
    await u.click(dialog.getByRole('button', { name: 'Confirm settlement' }));
    expect(await screen.findByText('Credit application submitted; the target visit team must consent before finance approval.')).toBeInTheDocument();
  });

  it('previews a percentage of the share before tax with its tax as the new credit (rule 49 (b))', async () => {
    const u = userEvent.setup();
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({
      items: [{
        id: 'l1', invoice_id: 'inv1', service_id: null, procedure_id: null, planned_procedure_id: null, line_kind: 'procedure',
        description: 'Filling', quantity: 1, unit_price: '100.00', discount: '0.00', total: '115.00', tooth_number: null, vat_exempt: false,
        patient_share: '100.00', insurer_share: '0.00', patient_tax: '15.00', insurer_tax: '0.00',
      }] as invoicesApi.Invoice['items'],
    }));
    renderInvoice(grants('payments:refund', 'invoices:discount') as typeof adminUser);
    await u.click(await screen.findByRole('button', { name: 'Discount after payment' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Discount after payment' }));
    await u.selectOptions(dialog.getByRole('combobox', { name: 'Discount type' }), 'percentage');
    await u.type(dialog.getByRole('spinbutton', { name: 'Discount' }), '10');
    expect(dialog.getByText(/^Available credit/)).toHaveTextContent('11.50');
    expect(dialog.getByText(/^Reduces outstanding by/)).toHaveTextContent('0.00');
  });

  it('a refunded-in-full payment shows no Refund; without Payments Refund there is none either', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(
      invoice({ payments: [payment({ refunded: '115.00' }), payment({ id: 'pay2', payment_number: 'PAY-00002', kind: 'refund', refund_of_payment_id: 'pay1' })] })
    );
    const first = renderInvoice(grants('payments:refund') as typeof adminUser);
    await screen.findByText('PAY-00001');
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
    first.unmount();

    vi.mocked(invoicesApi.get).mockResolvedValue(invoice());
    renderInvoice(grants() as typeof adminUser);
    await screen.findByText('PAY-00001');
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  });

  it('Credit note on an issued invoice opens the dialog (Invoices Update); a reader has no button, a draft none', async () => {
    const u = userEvent.setup();
    const first = renderInvoice(grants() as typeof adminUser);
    await u.click(await screen.findByRole('button', { name: 'Credit note' }));
    expect(await screen.findByRole('dialog', { name: 'Create credit note' })).toBeInTheDocument();
    first.unmount();

    const reader = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'invoices:read'], scopes: { ...receptionistUser.scopes, 'invoices:read': 'all' } };
    const second = renderInvoice(reader as typeof adminUser);
    await screen.findByText('PAY-00001');
    expect(screen.queryByRole('button', { name: 'Credit note' })).toBeNull();
    second.unmount();

    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ status: 'draft', payments: [] }));
    renderInvoice(grants() as typeof adminUser);
    await screen.findByText('Draft', { selector: 'span' });
    expect(screen.queryByRole('button', { name: 'Credit note' })).toBeNull();
  });

  it('each credit note row has a print menu', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(
      invoice({ credit_notes: [{ id: 'c1', credit_number: 'CN-2026-00001', reason: 'Fix', procedure_id: null, patient_amount: '10.00', insurer_amount: '0.00', patient_tax: '1.30', insurer_tax: '0.00' }] })
    );
    renderInvoice(grants() as typeof adminUser);
    expect(await screen.findByText('CN-2026-00001')).toBeInTheDocument();
    // The header action and the row's print menu share the label.
    expect(screen.getAllByRole('button', { name: 'Credit note' })).toHaveLength(2);
  });

  it('the payments list offers Refund per payment row with Payments Refund', async () => {
    const u = userEvent.setup();
    const row = {
      ...payment(), invoice_id: 'inv1', patient_id: 'p1', received_by: 'u3', created_at: '2026-10-07T08:00:00.000Z', invoice_number: 'INV-2026-00001', invoice_status: 'paid',
      patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' }, received_by_user: { id: 'u3', name: 'Rana', name_ar: null },
    } as paymentsApi.PaymentRow;
    vi.mocked(paymentsApi.list).mockReset().mockResolvedValue({ items: [row], total: 1, skip: 0, take: 20 });
    renderPage(<Payments />, { route: '/billing/payments', path: '/billing/payments', user: grants('payments:refund') as typeof adminUser });
    await u.click(await screen.findByRole('button', { name: 'Refund payment PAY-00001' }));
    expect(await screen.findByRole('dialog', { name: 'Refund payment' })).toBeInTheDocument();
  });
});
