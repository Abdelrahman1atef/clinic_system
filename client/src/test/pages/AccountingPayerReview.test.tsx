import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accountingApi from '../../api/accounting';
import * as invoicesApi from '../../api/invoices';
import * as insurerApi from '../../api/insurer-payments';
import AccountingPayerReview from '../../components/accounting/AccountingPayerReview';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting');
vi.mock('../../api/invoices');
vi.mock('../../api/insurer-payments');

const invoice = {
  id: 'invoice-linked', invoice_number: 'INV-2026-00001', patient: { patient_number: 'P-100', name: 'Patient One' },
  encounter_id: 'encounter-linked', appointment_id: null, treatment_plan_id: null, patient_balance: '0.00', insurer_balance: '100.00', items: [],
} as unknown as invoicesApi.Invoice;

describe('<AccountingPayerReview>', () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(accountingApi.listInsurerAdjudications).mockReset().mockResolvedValue([]);
    vi.mocked(accountingApi.recordInsurerDecision).mockReset().mockResolvedValue({} as accountingApi.InsurerAdjudication);
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    vi.mocked(insurerApi.submitAdjudicationRequest).mockReset().mockResolvedValue({} as insurerApi.InsurerApprovalRequest);
  });

  it('submits episode-linked payer decisions as exact approval requests', async () => {
    const user = userEvent.setup();
    const requester = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:update', 'care_episodes:financial_request'] };
    renderPage(<AccountingPayerReview />, { user: requester, path: '/billing/accounting/payers', route: '/billing/accounting/payers?invoice=invoice-linked' });

    await screen.findByText(/INV-2026-00001/);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Insurer decision' }), 'transfer_to_patient');
    await user.type(screen.getByRole('spinbutton', { name: 'Amount resolved' }), '25');
    await user.type(screen.getByRole('textbox', { name: 'Decision reason' }), 'Coverage limit reached');
    await user.type(screen.getByRole('textbox', { name: 'Contract reference or evidence' }), 'POLICY-ADJ-25');
    await user.click(screen.getByRole('button', { name: 'Record decision' }));
    await answerConfirm(user, 'Confirm this immutable insurer responsibility decision?');

    await waitFor(() => expect(insurerApi.submitAdjudicationRequest).toHaveBeenCalledWith('invoice-linked', expect.objectContaining({
      decision: 'transfer_to_patient', amount: '25', payer_reason: 'Coverage limit reached', contract_reference: 'POLICY-ADJ-25',
      reason: 'Coverage limit reached', idempotency_key: expect.any(String),
    })));
    expect(accountingApi.recordInsurerDecision).not.toHaveBeenCalled();
    expect(await screen.findByText('Request sent for independent approval.')).toBeInTheDocument();
  });
});
