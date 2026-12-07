import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RefundDialog } from '../../../components/billing/RefundDialog';
import { CreditNoteDialog } from '../../../components/billing/CreditNoteDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), refund: vi.fn() }));

const invoice = {
  id: 'inv1', invoice_number: 'INV-2026-00001', status: 'paid', currency: 'SAR', insurer_total: '0.00', credit_notes: [],
  items: [
    { id: 'l1', procedure_id: 'proc1', description: 'Filling', patient_share: '100.00', patient_tax: '15.00', insurer_share: '0.00', insurer_tax: '0.00' },
    { id: 'l2', procedure_id: null, description: 'Consultation', patient_share: '50.00', patient_tax: '7.50', insurer_share: '0.00', insurer_tax: '0.00' },
  ],
} as unknown as invoicesApi.Invoice;

describe('paymentsApi.refundableOf', () => {
  it('is the payment less what the server says was refunded of it (never below zero)', async () => {
    const { refundableOf } = await vi.importActual<typeof import('../../../api/payments')>('../../../api/payments');
    expect(refundableOf({ amount: '115.00', refunded: '30.00' })).toBe('85.00');
    expect(refundableOf({ amount: '115.00', refunded: '0.00' })).toBe('115.00');
    expect(refundableOf({ amount: '115.00', refunded: '115.00' })).toBe('0.00');
    expect(refundableOf({ amount: '10.00', refunded: '12.00' })).toBe('0.00');
  });
});

/** 022 US7 (contracts/ui.md *RefundDialog*): the refundable amount is pre-filled; a reason is required. */
describe('<RefundDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(paymentsApi.refund).mockReset().mockResolvedValue({ id: 'r1', payment_number: 'PAY-00002' } as paymentsApi.RecordedPayment);
  });

  it('pre-fills the refundable amount, sends it with the reason and hands the refund back', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    renderPage(<RefundDialog open payment={{ id: 'pay1', payment_number: 'PAY-00001', refundable: '85.00' }} currency="SAR" onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByLabelText(/Amount/)).toHaveValue(85);
    await u.type(screen.getByLabelText(/Reason/), 'Overcharged');
    await u.click(screen.getByRole('button', { name: 'Refund' }));
    await waitFor(() => expect(paymentsApi.refund).toHaveBeenCalledWith('pay1', expect.objectContaining({ amount: '85.00', reason: 'Overcharged', idempotency_key: expect.any(String) })));
    expect(onSaved).toHaveBeenCalled();
  });

  it('passes an approval request response through to the caller', async () => {
    const u = userEvent.setup();
    const submitted = { approval_request: { id: 'fr1', request_type: 'refund', status: 'pending', expires_at: '2026-12-07T12:00:00.000Z', amount: '85.00', replayed: false } } as const;
    vi.mocked(paymentsApi.refund).mockResolvedValue(submitted);
    const onSaved = vi.fn();
    renderPage(<RefundDialog open payment={{ id: 'pay1', payment_number: 'PAY-00001', refundable: '85.00' }} currency="SAR" onClose={vi.fn()} onSaved={onSaved} />);
    await u.type(screen.getByLabelText(/Reason/), 'Overcharged');
    await u.click(screen.getByRole('button', { name: 'Refund' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(submitted));
    expect(paymentsApi.refund).toHaveBeenCalledWith('pay1', expect.objectContaining({ amount: '85.00', reason: 'Overcharged', idempotency_key: expect.any(String) }));
  });

  it('shows the server field error on the amount and stays open', async () => {
    const u = userEvent.setup();
    vi.mocked(paymentsApi.refund).mockRejectedValue(makeApiError(422, 'The refund is more than the remaining refundable amount', { amount: 'The refund is more than the remaining refundable amount' }));
    const onSaved = vi.fn();
    renderPage(<RefundDialog open payment={{ id: 'pay1', payment_number: 'PAY-00001', refundable: '85.00' }} currency="SAR" onClose={vi.fn()} onSaved={onSaved} />);
    await u.type(screen.getByLabelText(/Reason/), 'Too much');
    await u.click(screen.getByRole('button', { name: 'Refund' }));
    expect(await screen.findAllByText(/more than the remaining refundable amount/)).not.toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

/** 022 US7 (contracts/ui.md *CreditNoteDialog*): a procedure or amounts per share; opened with a procedure it is pre-chosen. */
describe('<CreditNoteDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.createCreditNote).mockReset().mockResolvedValue({ id: 'c1', credit_number: 'CN-2026-00001' } as invoicesApi.RecordedCreditNote);
  });

  it('opened with a procedure it is chosen and reasoned already: Save is the only click', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    renderPage(<CreditNoteDialog open invoice={invoice} procedureId="proc1" onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByLabelText('Procedure')).toHaveValue('proc1');
    expect(screen.getByText(/credited at/)).toHaveTextContent(/115\.00/);
    await u.click(screen.getByRole('button', { name: 'Save credit note' }));
    await waitFor(() => expect(invoicesApi.createCreditNote).toHaveBeenCalledWith('inv1', { reason: 'Procedure cancelled', procedure_id: 'proc1' }, expect.any(String)));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ credit_number: 'CN-2026-00001' }));
  });

  it('by amount: sends the patient amount and the reason (no insurer field without an insurer share)', async () => {
    const u = userEvent.setup();
    renderPage(<CreditNoteDialog open invoice={invoice} onClose={vi.fn()} onSaved={vi.fn()} />);
    await u.click(screen.getByRole('radio', { name: 'An amount' }));
    expect(screen.queryByLabelText('Insurer share')).toBeNull();
    await u.type(screen.getByLabelText('Patient share'), '40');
    await u.type(screen.getByLabelText(/Reason/), 'Price correction');
    await u.click(screen.getByRole('button', { name: 'Save credit note' }));
    await waitFor(() => expect(invoicesApi.createCreditNote).toHaveBeenCalledWith('inv1', { reason: 'Price correction', patient_amount: '40', insurer_amount: null }, expect.any(String)));
  });

  it('a procedure already credited is not offered again', () => {
    const credited = { ...invoice, credit_notes: [{ procedure_id: 'proc1' }] } as unknown as invoicesApi.Invoice;
    renderPage(<CreditNoteDialog open invoice={credited} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByRole('radio', { name: 'A procedure' })).toBeNull();
  });
});
