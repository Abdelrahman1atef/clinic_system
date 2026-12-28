import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PaymentDialog } from '../../../components/billing/PaymentDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, makeApiError } from '../../mocks/api';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), create: vi.fn() }));
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

const draft = {
  id: 'inv1', updated_at: '2026-01-01T00:00:00.000Z', invoice_number: null, status: 'draft', patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' }, encounter: null,
  patient_balance: '230.00', total: '230.00', currency: 'SAR', discount_type: null, discount_amount: '0.00',
  items: [{ id: 'l1', line_kind: 'consultation', service_id: null, description: 'New consultation', quantity: 1, total: '200.00' }], warnings: [],
} as unknown as invoicesApi.Invoice;

const withGrant = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:discount'], scopes: { ...adminUser.scopes, 'invoices:discount': 'all' } };

/** 037 (MVP v1.33 §12 rule 30; contracts/ui.md *Payment dialog*): the discount at payment, for holders of Invoices Discount only. */
describe('<PaymentDialog> — 037 discount on a draft', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(draft);
    vi.mocked(invoicesApi.update).mockReset().mockResolvedValue({ ...draft, discount_type: 'percentage', discount_amount: '10.00', patient_balance: '207.00', total: '207.00' } as invoicesApi.Invoice);
    vi.mocked(paymentsApi.create).mockReset();
  });

  it('shows no discount without the grant', async () => {
    renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />);
    await screen.findByTestId('payment-review');
    expect(screen.queryByLabelText('Discount')).toBeNull();
  });

  it('applies a percentage discount before issuing and takes the new balance', async () => {
    const user = userEvent.setup();
    renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />, { user: withGrant as typeof adminUser });
    await screen.findByTestId('payment-review');
    await user.click(screen.getByRole('radio', { name: 'Percent' }));
    await user.type(screen.getByLabelText('Discount'), '10');
    await user.click(screen.getByRole('button', { name: 'Apply discount' }));
    await waitFor(() => expect(invoicesApi.update).toHaveBeenCalledWith('inv1', { discount_type: 'percentage', discount_amount: 10, expected_updated_at: draft.updated_at }));
    await waitFor(() => expect(screen.getByLabelText(/Amount/)).toHaveValue(207));
  });

  it('shows the server\'s refusal under the field (over the maximum)', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.update).mockRejectedValue(makeApiError(422, 'A discount above 10% needs the owner.', { discount_amount: 'A discount above 10% needs the owner.' }));
    renderPage(<PaymentDialog open invoiceId="inv1" onClose={vi.fn()} />, { user: withGrant as typeof adminUser });
    await screen.findByTestId('payment-review');
    await user.type(screen.getByLabelText('Discount'), '50');
    await user.click(screen.getByRole('button', { name: 'Apply discount' }));
    expect(await screen.findByText('A discount above 10% needs the owner.')).toBeInTheDocument();
  });
});
