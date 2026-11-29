import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PaymentDialog } from '../../../components/billing/PaymentDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import * as reportEventsApi from '../../../api/report-events';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, makeApiError } from '../../mocks/api';
import { buildNoChargeTicketBlob } from '../../../components/billing/ticketPdf';
import { buildInvoicePdfBlob } from '../../../components/billing/invoicePdf';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));
vi.mock('../../../components/billing/ticketPdf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../components/billing/ticketPdf')>()),
  buildNoChargeTicketBlob: vi.fn().mockResolvedValue(new Blob()),
}));
vi.mock('../../../components/billing/invoicePdf', () => ({
  buildInvoicePdfBlob: vi.fn().mockResolvedValue(new Blob()),
}));
vi.mock('../../../components/billing/reportHeaders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../components/billing/reportHeaders')>()),
  printPdf: async (build: () => Promise<Blob>) => { await build(); },
}));

const invoice = {
  id: 'inv1', invoice_number: 'INV-2026-00001', status: 'issued', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04' }, patient_balance: '115.00', currency: 'SAR',
} as unknown as invoicesApi.Invoice;

const recorded = (over: Partial<paymentsApi.RecordedPayment> = {}): paymentsApi.RecordedPayment => ({
  id: 'pay1', invoice_id: 'inv1', patient_id: 'p1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '115.00', payment_method: 'cash',
  payment_date: '2026-10-07', reference_number: null, notes: null, refund_reason: null, status: 'completed', received_by: 'u1', created_at: '2026-10-07T08:00:00.000Z',
  invoice: { id: 'inv1', status: 'paid', patient_balance: '0.00' }, ...over,
});

/**
 * 022 US3 (contracts/ui.md *PaymentDialog*; MVP v1.17 §12 rule 19): the amount is the patient balance, the method is Cash,
 * *Save* is one click, and the receipt print is offered in the same dialog afterwards.
 */
describe('<PaymentDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(paymentsApi.create).mockReset().mockResolvedValue(recorded());
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  it('pre-fills the balance and selects Cash, so Save alone records a full cash payment', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByLabelText(/Amount/)).toHaveValue(115);
    expect(screen.getByRole('radio', { name: 'Cash' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '115.00', payment_method: 'cash' }), expect.any(String)));
    expect(paymentsApi.create).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ payment_number: 'PAY-00001' }));
  });

  it('after saving, shows the result, what is left, and offers the receipt in the same dialog', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByTestId('payment-saved')).toHaveTextContent('PAY-00001');
    expect(screen.getByTestId('payment-saved')).toHaveTextContent(/Balance left on the invoice/);
    expect(screen.getByRole('button', { name: 'Receipt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save payment' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0);
  });

  it('v1.63.12 rule 46: after saving, a Print ticket control sits next to the receipt', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Print ticket' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByRole('button', { name: 'Print ticket' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Receipt' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Print ticket' }));
    expect(await screen.findByText('Print')).toBeInTheDocument();
    expect(screen.getByText('Save PDF')).toBeInTheDocument();
  });

  it('the receipt menu offers Print and Save PDF', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await user.click(await screen.findByRole('button', { name: 'Receipt' }));
    expect(await screen.findByText('Print')).toBeInTheDocument();
    expect(screen.getByText('Save PDF')).toBeInTheDocument();
  });

  it('sends the chosen method, a changed amount and the reference', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    await user.clear(screen.getByLabelText(/Amount/));
    await user.type(screen.getByLabelText(/Amount/), '50');
    await user.click(screen.getByRole('radio', { name: 'Card' }));
    await user.type(screen.getByLabelText('Reference number'), 'AUTH-9');
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() =>
      expect(paymentsApi.create).toHaveBeenCalledWith('inv1', { amount: '50', payment_method: 'card', reference_number: 'AUTH-9', notes: null }, expect.any(String))
    );
  });

  it('audit FIN-13: a re-submit of the same request carries the same Idempotency-Key; a changed amount gets a new one', async () => {
    const user = userEvent.setup();
    vi.mocked(paymentsApi.create).mockRejectedValueOnce(makeApiError(503, 'The service is restarting')).mockRejectedValueOnce(makeApiError(503, 'The service is restarting'));
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(paymentsApi.create).mock.calls.map((c) => c[2]);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
    await user.clear(screen.getByLabelText(/Amount/));
    await user.type(screen.getByLabelText(/Amount/), '40');
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledTimes(3));
    expect(vi.mocked(paymentsApi.create).mock.calls[2][2]).not.toBe(keys[0]);
  });

  it('offers no insurance method', () => {
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    expect(screen.queryByRole('radio', { name: 'Insurance' })).toBeNull();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Cash', 'Card', 'Bank transfer', 'Other']);
  });

  it('shows a refused amount on the field and keeps the form open', async () => {
    const user = userEvent.setup();
    vi.mocked(paymentsApi.create).mockRejectedValue(makeApiError(422, 'The payment is more than the patient balance', { amount: 'The payment is more than the patient balance' }));
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    expect((await screen.findAllByText('The payment is more than the patient balance')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('payment-saved')).toBeNull();
  });

  it('reads the invoice when it is not handed over, then pre-fills the balance', async () => {
    renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText(/Amount/)).toHaveValue(115));
    expect(invoicesApi.get).toHaveBeenCalledWith('inv1');
  });

  describe('a draft (reception notes N9/N18): reviewed, issued, then paid in the same dialog', () => {
    const draft = {
      ...invoice,
      invoice_number: null,
      status: 'draft',
      total: '115.00',
      provider: { id: 'd1', name: 'Dina Doctor', name_ar: null },
      encounter: { ...invoice.encounter, visit_category: 'new_consultation' },
      items: [{ id: 'l1', line_kind: 'consultation', service_id: null, description: 'New consultation', quantity: 1, total: '100.00' }],
      warnings: ['billing.no_nationality'],
    } as unknown as invoicesApi.Invoice;

    beforeEach(() => {
      vi.mocked(invoicesApi.get).mockResolvedValue(draft);
      vi.mocked(invoicesApi.issue).mockReset().mockResolvedValue({ ...invoice, status: 'issued', invoice_number: 'INV-2026-00007', patient_balance: '115.00' } as invoicesApi.Invoice);
    });

    it('shows the lines, the total, the doctor and the warnings, then issues and records the payment on one click', async () => {
      const user = userEvent.setup();
      renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
      const review = await screen.findByTestId('payment-review');
      expect(screen.getByRole('heading', { name: 'Issue the invoice and take payment' })).toBeInTheDocument();
      expect(review).toHaveTextContent(/New consultation/);
      expect(review).toHaveTextContent(/115\.00/);
      expect(screen.getByText(/Doctor: Dina Doctor/)).toBeInTheDocument();
      expect(screen.getByLabelText(/Amount/)).toHaveValue(115);

      await user.click(screen.getByRole('button', { name: 'Issue and save payment' }));
      await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '115.00', payment_method: 'cash' }), expect.any(String)));
      expect(invoicesApi.issue).toHaveBeenCalledWith('inv1');
      expect(vi.mocked(invoicesApi.issue).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(paymentsApi.create).mock.invocationCallOrder[0]);
      expect(await screen.findByTestId('payment-saved')).toHaveTextContent('PAY-00001');
    });

    it('a zero total is issued as paid: no payment, the dialog says nothing is due', async () => {
      const user = userEvent.setup();
      vi.mocked(invoicesApi.issue).mockResolvedValue({ ...invoice, status: 'paid', invoice_number: 'INV-2026-00008', patient_balance: '0.00' } as invoicesApi.Invoice);
      renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
      await user.click(await screen.findByRole('button', { name: 'Issue and save payment' }));
      expect(await screen.findByText('Invoice INV-2026-00008 issued — nothing is due.')).toBeInTheDocument();
      expect(paymentsApi.create).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Issue and save payment' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Print ticket' })).toBeNull();
    });

    it.each([
      { paymentsRead: true, invoicesRead: true },
      { paymentsRead: false, invoicesRead: true },
      { paymentsRead: true, invoicesRead: false },
    ])('offers free follow-up print actions according to read permissions (%o)', async ({ paymentsRead, invoicesRead }) => {
      const user = userEvent.setup();
      const freeDraft = {
        ...draft, appointment_id: 'a1', encounter: null, total: '0.00', patient_balance: '0.00',
        items: [{ ...draft.items[0], description: 'Follow-up consultation', unit_price: '0.00', total: '0.00' }],
      };
      const settled = { ...freeDraft, status: 'paid' as const, invoice_number: 'INV-2026-00008' };
      vi.mocked(invoicesApi.issue).mockResolvedValue(settled);
      const ticketVisit = { ticketNumber: 12, room: 'Room 1' };
      const permissions = ['invoices:create', 'payments:create'];
      if (invoicesRead) permissions.push('invoices:read');
      if (paymentsRead) permissions.push('payments:read');
      renderPage(<PaymentDialog open invoiceId="inv1" invoice={freeDraft} ticketVisit={ticketVisit} onClose={vi.fn()} />, {
        user: { ...adminUser, permissions, scopes: undefined },
      });

      await user.click(screen.getByRole('button', { name: 'Issue invoice' }));
      expect(await screen.findByText('Invoice INV-2026-00008 issued — nothing is due.')).toBeInTheDocument();
      expect(paymentsApi.create).not.toHaveBeenCalled();
      const ticket = screen.queryByRole('button', { name: 'Print ticket' });
      const printInvoice = screen.queryByRole('button', { name: 'Print invoice' });
      expect(!!ticket).toBe(invoicesRead && paymentsRead);
      expect(!!printInvoice).toBe(invoicesRead);
      if (ticket) {
        await user.click(ticket);
        await user.click(screen.getByRole('button', { name: 'Print' }));
        await waitFor(() => expect(buildNoChargeTicketBlob).toHaveBeenCalledWith(expect.objectContaining({ invoice: settled, visit: ticketVisit })));
      }
      if (printInvoice) {
        await user.click(printInvoice);
        await user.click(screen.getByRole('button', { name: 'Print' }));
        await waitFor(() => expect(buildInvoicePdfBlob).toHaveBeenCalledWith(settled, undefined, 'en', expect.any(Function), expect.any(String)));
        expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'invoice', patient_id: 'p1', subject_id: 'inv1', format: 'pdf' });
      }
    });

    it('requires a separate payment when the balance increases after an issue-only review', async () => {
      const user = userEvent.setup();
      vi.mocked(invoicesApi.get).mockResolvedValue({ ...draft, total: '0.00', patient_balance: '0.00' });
      renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
      await user.click(await screen.findByRole('button', { name: 'Issue invoice' }));
      const save = await screen.findByRole('button', { name: 'Save payment' });
      expect(screen.getByLabelText(/Amount/)).toHaveValue(115);
      expect(paymentsApi.create).not.toHaveBeenCalled();

      await user.click(save);
      await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith(
        'inv1', expect.objectContaining({ amount: '115.00', payment_method: 'cash' }), expect.any(String),
      ));
      expect(invoicesApi.issue).toHaveBeenCalledTimes(1);
    });

    it('a payment refused after the issue keeps the issued invoice in the dialog, and a retry only pays', async () => {
      const user = userEvent.setup();
      vi.mocked(paymentsApi.create).mockRejectedValueOnce(makeApiError(422, 'The payment is more than the patient balance', { amount: 'The payment is more than the patient balance' }));
      renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
      await user.click(await screen.findByRole('button', { name: 'Issue and save payment' }));
      expect((await screen.findAllByText('The payment is more than the patient balance')).length).toBeGreaterThan(0);
      expect(screen.queryByTestId('payment-review')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Save payment' }));
      expect(await screen.findByTestId('payment-saved')).toBeInTheDocument();
      expect(invoicesApi.issue).toHaveBeenCalledTimes(1);
    });

    // 061 (MVP v1.61 §12 rule 17): the tax terms changed since the draft — the issue is refused, no payment is saved, *Refresh the draft* reads them again.
    it('an issue refused because the tax terms changed shows the message and Refresh the draft, saves no payment; Refresh then Issue and save payment works', async () => {
      const user = userEvent.setup();
      const message = 'The tax terms changed since this draft was made. Refresh the draft to issue it with the current terms.';
      vi.mocked(invoicesApi.issue).mockRejectedValueOnce(makeApiError(409, message, {}, { code: 'vat_changed', before: { vat_exempt_reason: 'none' }, after: { vat_exempt_reason: 'citizen' } }));
      vi.mocked(invoicesApi.refresh).mockReset().mockResolvedValue({ ...draft, vat_exempt_reason: 'citizen', patient_balance: '100.00', total: '100.00' } as invoicesApi.Invoice);
      renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
      await user.click(await screen.findByRole('button', { name: 'Issue and save payment' }));
      expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
      expect(paymentsApi.create).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Refresh the draft' }));
      await waitFor(() => expect(invoicesApi.refresh).toHaveBeenCalledWith('inv1'));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Refresh the draft' })).toBeNull());
      expect(screen.getByLabelText(/Amount/)).toHaveValue(100);

      await user.click(screen.getByRole('button', { name: 'Issue and save payment' }));
      expect(await screen.findByTestId('payment-saved')).toBeInTheDocument();
      expect(paymentsApi.create).toHaveBeenCalledTimes(1);
    });
  });
});
