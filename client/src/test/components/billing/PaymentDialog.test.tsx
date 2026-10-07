import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PaymentDialog } from '../../../components/billing/PaymentDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import * as reportEventsApi from '../../../api/report-events';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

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
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '115.00', payment_method: 'cash' })));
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
      expect(paymentsApi.create).toHaveBeenCalledWith('inv1', { amount: '50', payment_method: 'card', reference_number: 'AUTH-9', notes: null })
    );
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
});
