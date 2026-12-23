import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PaymentDialog } from '../../../components/billing/PaymentDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import * as reportEventsApi from '../../../api/report-events';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));
vi.mock('../../../components/billing/invoicePdf', () => ({ buildInvoicePdfBlob: vi.fn().mockResolvedValue(new Blob()) }));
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

/** The toast region is the polite live region; its children are the notices on screen (an inline Alert is a `status` too). */
const notices = () => {
  const region = screen.getAllByRole('status').find((el) => el.getAttribute('aria-live') === 'polite');
  return region ? Array.from(region.children) : [];
};

/**
 * #536 (owner 2026-12-23): a payment taken says so at the top of the screen, in a notice that goes away by itself — and only a
 * payment that took money says it, once.
 */
describe('<PaymentDialog> — the payment notice (#536)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(paymentsApi.create).mockReset().mockResolvedValue(recorded());
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  it('shows one notice naming the amount, the patient and the invoice number when a payment is saved', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />);
    expect(notices()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(notices()).toHaveLength(1));
    const [notice] = notices();
    expect(notice).toHaveTextContent(/115\.00/);
    expect(notice).toHaveTextContent('INV-2026-00001');
    expect(notice).toHaveTextContent('Sara Ali');
    expect(notice).toHaveTextContent('Payment SAR 115.00 recorded · Invoice INV-2026-00001 · Sara Ali');
    expect(notice).toHaveTextContent('Open invoice');
  });

  it('says nothing for a draft that is only issued — no money was taken', async () => {
    const user = userEvent.setup();
    const draft = {
      ...invoice, invoice_number: null, status: 'draft', total: '0.00', patient_balance: '0.00',
      items: [{ id: 'l1', line_kind: 'consultation', service_id: null, description: 'Follow-up consultation', quantity: 1, unit_price: '0.00', total: '0.00' }],
      warnings: [],
    } as unknown as invoicesApi.Invoice;
    vi.mocked(invoicesApi.get).mockResolvedValue(draft);
    vi.mocked(invoicesApi.issue).mockReset().mockResolvedValue({ ...draft, status: 'paid', invoice_number: 'INV-2026-00008' } as invoicesApi.Invoice);
    renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Issue invoice' }));
    expect(await screen.findByText('Invoice INV-2026-00008 issued — nothing is due.')).toBeInTheDocument();
    expect(paymentsApi.create).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);
  });

  it('says it once for one payment: reopening the dialog and replaying the same payment adds no second notice', async () => {
    const user = userEvent.setup();
    // The board keeps the dialog mounted and reopens it on the same invoice; the Idempotency-Key is unchanged, so the server
    // replays the payment it already took. That is the same payment, and it must not be announced twice.
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>reopen</button>
          <PaymentDialog open={open} invoiceId="inv1" invoice={invoice} onClose={() => setOpen(false)} />
        </>
      );
    }
    renderPage(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(notices()).toHaveLength(1));

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).find((button) => button.textContent?.trim() === 'Close') as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'reopen' }));
    await user.click(await screen.findByRole('button', { name: 'Save payment' }));

    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledTimes(2));
    expect(vi.mocked(paymentsApi.create).mock.calls[0][2]).toBe(vi.mocked(paymentsApi.create).mock.calls[1][2]);
    await waitFor(() => expect(screen.getByTestId('payment-saved')).toBeInTheDocument());
    expect(notices()).toHaveLength(1);
  });
});
