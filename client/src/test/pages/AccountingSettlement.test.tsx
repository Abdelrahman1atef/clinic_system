import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import * as invoicesApi from '../../api/invoices';
import AccountingAdvances from '../../components/accounting/AccountingAdvances';
import AccountingPayerReview from '../../components/accounting/AccountingPayerReview';
import { adminUser } from '../mocks/api';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listPatientAdvances: vi.fn(), listInsurerAdjudications: vi.fn(), resolveAppeal: vi.fn(), recordInsurerDecision: vi.fn(),
}));
vi.mock('../../api/invoices', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/invoices')>(), get: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

const advance = { id: 'advance-1', receipt_number: 'ADV-1', patient_id: 'patient-1', branch_id: 'branch-1', amount: '50.00', available: '25.00',
  applied: '20.00', refunded: '5.00', reversed: '0.00', payment_method: 'cash', received_on: '2026-12-04', reference_number: null, received_by: 'user-1',
  posting_status: 'posted', posting_error_code: null, patient: { id: 'patient-1', patient_number: 'P-1', first_name: 'Amal', last_name: 'Patient', first_name_ar: 'أمل', last_name_ar: 'مريضة' },
  applications: [{ id: 'app-1', invoice_id: 'invoice-1', invoice_number: 'INV-1', amount: '20.00', applied_on: '2026-12-04' }],
  refunds: [{ id: 'refund-1', amount: '5.00', reason: 'Patient request', refunded_on: '2026-12-04' }], reversals: [] } as accounting.PatientAdvanceRecord;

const appeal = { id: 'appeal-1', invoice_id: 'invoice-1', decision: 'await_appeal', amount: '12.00', payer_reason: 'Contract cap',
  contract_reference: 'Schedule A §4.2', decided_on: '2026-12-04', resolves_adjudication_id: null, credit_note_id: null,
  posting_status: 'not_captured', posting_error_code: null,
  invoice: { id: 'invoice-1', invoice_number: 'INV-1', status: 'issued', branch_id: 'branch-1', patient_balance: '8.00', insurer_balance: '92.00',
    patient: { id: 'patient-1', patient_number: 'P-1', first_name: 'Amal', last_name: 'Patient', first_name_ar: 'أمل', last_name_ar: 'مريضة' },
    insurance_company: { id: 'insurer-1', name: 'North Insurance', name_ar: 'تأمين الشمال' } },
  actor: { first_name: 'Finance', last_name: 'User' }, resolutions: [] } as accounting.InsurerAdjudication;

const financeUser = { ...adminUser, permissions: [...adminUser.permissions, 'payments:read', 'payments:create', 'payments:refund', 'invoices:read', 'invoices:update'] };

it('shows advance balances, movement history and actual posting state in English and Arabic', async () => {
  vi.mocked(accounting.listPatientAdvances).mockResolvedValue([advance]);
  await switchLanguage('en');
  const { unmount } = renderPage(<AccountingAdvances />, { user: financeUser });
  expect(await screen.findByText('ADV-1 · P-1 · Amal Patient')).toBeInTheDocument();
  expect(screen.getByText(/Available 25\.00/)).toBeInTheDocument();
  expect(screen.getByText('Posting: Posted')).toBeInTheDocument();
  await userEvent.setup().click(screen.getByText('Transaction and audit history'));
  expect(screen.getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/billing/invoices/invoice-1');
  expect(accounting.listPatientAdvances).toHaveBeenCalled();
  unmount();

  vi.mocked(accounting.listPatientAdvances).mockResolvedValue([advance]);
  await switchLanguage('ar');
  renderPage(<AccountingAdvances />, { user: financeUser });
  expect(await screen.findByText('حالة الترحيل: مرحّل')).toBeInTheDocument();
  expect(document.documentElement.dir).toBe('rtl');
});

it('resolves an appeal with required reason and evidence and records the action', async () => {
  vi.mocked(accounting.listInsurerAdjudications).mockResolvedValue([appeal]);
  vi.mocked(accounting.resolveAppeal).mockResolvedValue({} as never);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingPayerReview />, { user: financeUser });
  expect(await screen.findByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/billing/invoices/invoice-1');
  await actor.type(screen.getByLabelText('Amount resolved'), '5.00');
  expect(screen.getByText('Decision reason')).toBeInTheDocument();
  const reasonInput = document.querySelector<HTMLInputElement>('input[name="reason-appeal-1"]')!;
  const evidenceInput = document.querySelector<HTMLInputElement>('input[name="reference-appeal-1"]')!;
  await actor.type(reasonInput, 'Insurer accepted the appeal');
  await actor.clear(evidenceInput);
  await actor.type(evidenceInput, 'Appeal reference AR-15');
  await actor.click(screen.getByRole('button', { name: 'Record resolution' }));
  await answerConfirm(actor, 'Record this immutable appeal resolution?');
  await waitFor(() => expect(accounting.resolveAppeal).toHaveBeenCalledWith('invoice-1', expect.objectContaining({
    resolves_adjudication_id: 'appeal-1', decision: 'appeal_upheld', amount: '5', payer_reason: 'Insurer accepted the appeal', contract_reference: 'Appeal reference AR-15',
  }), expect.any(String)));
  expect(await screen.findByText('The appeal resolution was recorded.')).toBeInTheDocument();
});

it('opens denial review from an insurer invoice and records a permitted responsibility decision', async () => {
  const invoice = { id: 'invoice-1', invoice_number: 'INV-1', patient: { id: 'patient-1', patient_number: 'P-1', name: 'Amal Patient' },
    patient_balance: '8.00', insurer_balance: '92.00', items: [{ id: 'line-1', description: 'Exam' }] } as unknown as invoicesApi.Invoice;
  vi.mocked(invoicesApi.get).mockResolvedValue(invoice);
  vi.mocked(accounting.listInsurerAdjudications).mockResolvedValue([]);
  vi.mocked(accounting.recordInsurerDecision).mockResolvedValue({} as never);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingPayerReview />, { user: financeUser, route: '/billing/accounting/payers?invoice=invoice-1', path: '/billing/accounting/payers' });
  expect(await screen.findByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/billing/invoices/invoice-1');
  await actor.selectOptions(screen.getByLabelText('Insurer decision'), 'credit_loss');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="new-denial-amount"]')!, '10.00');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="new-denial-reason"]')!, 'Verified contractual exclusion');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="new-denial-evidence"]')!, 'Policy section 8');
  await actor.click(screen.getByRole('button', { name: 'Record decision' }));
  await answerConfirm(actor, 'Confirm this immutable insurer responsibility decision?');
  await waitFor(() => expect(accounting.recordInsurerDecision).toHaveBeenCalledWith('invoice-1', expect.objectContaining({
    decision: 'credit_loss', amount: '10', payer_reason: 'Verified contractual exclusion', contract_reference: 'Policy section 8',
  }), expect.any(String)));
});

it('renders payer-review sources and decisions in Arabic RTL', async () => {
  vi.mocked(accounting.listInsurerAdjudications).mockResolvedValue([appeal]);
  await switchLanguage('ar');
  renderPage(<AccountingPayerReview />, { user: financeUser });
  expect(await screen.findByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/billing/invoices/invoice-1');
  expect(screen.getByText('نقل المسؤولية إلى المريض')).toBeInTheDocument();
  expect(document.documentElement.dir).toBe('rtl');
});
