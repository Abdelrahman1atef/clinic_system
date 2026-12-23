import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import { PaymentDialog } from '../../../components/billing/PaymentDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

/**
 * 079 (#129): the desk must be told when an invoice issues without the accounts recording it - and told it in the state the desk ends up in.
 *
 * The first version of this change put the sentence inside the payment *form*, which the receipt replaces the moment the payment is recorded.
 * The usual path is a draft invoice plus a payment, so the sentence was gone by the time anyone could read it: this test renders the dialog,
 * takes the payment, and looks for the sentence on the receipt that follows.
 */
vi.mock('../../../api/payments');
vi.mock('../../../api/invoices');

const patient = { id: 'p1', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null };

const draft = {
  id: 'inv1',
  invoice_number: null,
  status: 'draft',
  patient_balance: '50.00',
  total: '50.00',
  currency: 'EGP',
  patient,
  provider: null,
  encounter: null,
  warnings: [],
  items: [{ id: 'line1', description: 'Consultation', quantity: 1, total: '50.00' }],
} as unknown as invoicesApi.Invoice;

const issued = {
  ...draft,
  invoice_number: 'INV-2026-0007',
  status: 'issued',
  // The whole point: the invoice issued, and the accounts did not record it.
  ledger: { posted: false, reason: 'no_active_book' },
} as unknown as invoicesApi.Invoice;

const receipt = {
  id: 'pay1',
  payment_number: 'PAY-2026-0003',
  amount: '50.00',
  invoice: { ...issued, patient_balance: '0.00' },
} as unknown as paymentsApi.RecordedPayment;

describe('<PaymentDialog> and an invoice the accounts did not record (#129)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.issue).mockReset().mockResolvedValue(issued);
    vi.mocked(paymentsApi.create).mockReset().mockResolvedValue(receipt);
  });

  it('still says it on the receipt, after the payment replaced the form', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId={draft.id} invoice={draft} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /issue and save payment/i }));

    await waitFor(() => expect(screen.getByTestId('payment-saved')).toBeTruthy());
    // The notice itself, by the marker it renders with - not by one of its sentences: a posted invoice that slipped through and rendered the
    // *other* sentence would still be a warning about an invoice the accounts did record, and a string check for one sentence would miss it.
    const notice = screen.getByTestId('ledger-notice');
    expect(notice).toBeTruthy();
    expect(within(notice).getByText(/not activated yet/i)).toBeTruthy();
    // And the number it names is the invoice's, not a placeholder. Read inside the notice: #536's payment notice names the same
    // invoice number, so a page-wide text query would find the toast's copy as readily as the ledger's warning.
    expect(within(notice).getByText(/INV-2026-0007/)).toBeTruthy();
  });

  it('says it when the invoice issues with nothing to pay, the other state the form never returns to', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockResolvedValue({ ...issued, patient_balance: '0.00', total: '0.00' } as unknown as invoicesApi.Invoice);
    renderPage(<PaymentDialog open invoiceId={draft.id} invoice={{ ...draft, patient_balance: '0.00', total: '0.00' } as unknown as invoicesApi.Invoice} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /issue invoice/i }));

    await waitFor(() => expect(screen.getByTestId('ledger-notice')).toBeTruthy());
  });

  it('says nothing when the accounts did record it', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockResolvedValue({ ...issued, ledger: { posted: true } } as unknown as invoicesApi.Invoice);
    renderPage(<PaymentDialog open invoiceId={draft.id} invoice={draft} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /issue and save payment/i }));

    await waitFor(() => expect(screen.getByTestId('payment-saved')).toBeTruthy());
    // No notice at all - whichever sentence it might have carried.
    expect(screen.queryByTestId('ledger-notice')).toBeNull();
  });
});
