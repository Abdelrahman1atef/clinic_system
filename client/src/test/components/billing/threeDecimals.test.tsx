import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PaymentDialog } from '../../../components/billing/PaymentDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import * as reportEventsApi from '../../../api/report-events';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

const invoiceIn = (currency: string, patient_balance: string) =>
  ({
    id: 'inv1', invoice_number: 'INV-2026-00001', status: 'issued', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
    encounter: null, patient_balance, currency,
  }) as unknown as invoicesApi.Invoice;

const sessionIn = (currency: string) => ({ ...adminUser, organization: { currency } });

/**
 * 045 (MVP v1.43 §12 rule 36): a three-decimal clinic's money inputs step by 0.001 and send the fils; a two-decimal clinic's
 * by 0.01, as before.
 */
describe('money inputs in the clinic currency digits', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(paymentsApi.create).mockReset().mockResolvedValue({
      id: 'pay1', invoice_id: 'inv1', patient_id: 'p1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '10.500', payment_method: 'cash',
      payment_date: '2026-10-27', reference_number: null, notes: null, refund_reason: null, status: 'completed', received_by: 'u1', created_at: '2026-10-27T08:00:00.000Z',
      invoice: { id: 'inv1', status: 'paid', patient_balance: '0.000' },
    } as paymentsApi.RecordedPayment);
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  it('KWD: the amount steps by 0.001 and a fils payment is sent as typed', async () => {
    const user = userEvent.setup();
    const invoice = invoiceIn('KWD', '10.500');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />, { user: sessionIn('KWD') });
    const amount = screen.getByLabelText(/Amount/);
    expect(amount).toHaveAttribute('step', '0.001');
    await user.clear(amount);
    await user.type(amount, '1.125');
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '1.125' }), expect.any(String)));
  });

  it('SAR: the amount steps by 0.01', () => {
    const invoice = invoiceIn('SAR', '115.00');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    renderPage(<PaymentDialog open invoiceId="inv1" invoice={invoice} onClose={vi.fn()} />, { user: sessionIn('SAR') });
    expect(screen.getByLabelText(/Amount/)).toHaveAttribute('step', '0.01');
  });
});
