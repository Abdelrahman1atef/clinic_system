import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { ReactElement } from 'react';
import i18n from '../../i18n';
import * as accounting from '../../api/accounting';
import * as branchesApi from '../../api/branches';
import * as plansApi from '../../api/treatment-plans';
import AccountingAdvances from '../../components/accounting/AccountingAdvances';
import AccountingAllocations from '../../components/accounting/AccountingAllocations';
import AccountingOperations from '../../components/accounting/AccountingOperations';
import AccountingReports from '../../components/accounting/AccountingReports';
import { adminUser } from '../mocks/api';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

/**
 * #443: the accounting actions that ask first and had no test of the asking. Each is refused once and nothing may be sent, then
 * accepted and sent once. The other six confirmations are held by their own pages' tests.
 */
vi.mock('../../api/accounting', async (original) => Object.fromEntries(
  Object.entries(await original<typeof import('../../api/accounting')>()).map(([name, value]) => [name, typeof value === 'function' ? vi.fn() : value])));
vi.mock('../../api/branches', async (original) => ({ ...await original<typeof import('../../api/branches')>(), list: vi.fn() }));
vi.mock('../../api/treatment-plans', async (original) => ({ ...await original<typeof import('../../api/treatment-plans')>(), list: vi.fn() }));

const user = { ...adminUser, permissions: [...adminUser.permissions, 'payments:read', 'payments:refund', 'accounting:read', 'accounting:prepare',
  'accounting:approve', 'accounting:disburse', 'accounting:reconcile', 'accounting:reopen'] };
const person = { id: 'patient-1', patient_number: 'P-1', first_name: 'Amal', last_name: 'Patient', first_name_ar: null, last_name_ar: null };
const chart = (id: string, type: 'asset' | 'expense', source_mapping: string) => ({ id, code: id, name_en: id, name_ar: id, type, source_mapping, allows_posting: true, is_control: false });
const t = (key: string) => i18n.t(key);
const press = async (actor: UserEvent, key: string) => actor.click(await screen.findByRole('button', { name: t(key) }));

beforeEach(async () => {
  await switchLanguage('en');
  const mock = vi.mocked(accounting);
  for (const list of [mock.listAccountingSuppliers, mock.listAccountingStockItems, mock.listAccountingStockBalances, mock.listAccountingStockMovements,
    mock.listAccountingSupplierBills, mock.listBankStatements, mock.listBankStatementLines, mock.listBankMatchCandidates, mock.listManualAccountingEntries]) list.mockResolvedValue([]);
  mock.listAccountingCostSchedules.mockResolvedValue({ contracts: [], assets: [] });
  // #990: the receipts waiting for a bill are their own list now, and an unmocked one leaves the page in an error state.
  mock.listAccountingPendingReceipts.mockResolvedValue({ items: [], total: 0 });
  mock.listAccountingChartAccounts.mockResolvedValue([chart('fee', 'expense', 'processing_fee_expense'), chart('processor', 'asset', 'processor_clearing')] as accounting.AccountingChartAccount[]);
  vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'branch-1', name: 'Main' }] as branchesApi.Branch[]);
  vi.mocked(plansApi.list).mockResolvedValue({ items: [] } as never);
});

const statement = () => {
  vi.mocked(accounting.listBankStatements).mockResolvedValue([{ id: 'st-1', account_id: 'processor', statement_ref: 'jan' }] as accounting.BankStatement[]);
  vi.mocked(accounting.listBankStatementLines).mockResolvedValue([{ id: 'line-1', account_id: 'processor', line_number: 1, transaction_id: 'tx', transaction_day: '2026-01-05',
    amount_minor: '-700', matched_minor: '0', reference: 'ref', status: 'unmatched' }] as accounting.BankStatementLine[]);
};
const advance = () => vi.mocked(accounting.listPatientAdvances).mockResolvedValue([{ id: 'advance-1', receipt_number: 'ADV-1', patient_id: 'patient-1', amount: '50.00', available: '25.00',
  applied: '0.00', refunded: '0.00', reversed: '0.00', payment_method: 'cash', received_on: '2026-12-04', posting_status: 'posted', posting_error_code: null, patient: person,
  applications: [], refunds: [], reversals: [] }] as unknown as accounting.PatientAdvanceRecord[]);
const typeRefund = async (actor: UserEvent) => actor.type(await screen.findByLabelText(t('accounting.advances.refund_amount')), '5');

const cases: { name: string; page: ReactElement; question: string; button: string; sent: () => unknown; given: () => void; fill?: (actor: UserEvent) => Promise<unknown>;
  /** The part of the request body the case exists to pin, asserted with `toHaveBeenCalledWith` when present. */
  sentWith?: Record<string, unknown> }[] = [
  { name: 'a refund of patient credit', page: <AccountingAdvances />, question: 'accounting.advances.confirm_refund', button: 'accounting.advances.refund',
    sent: () => accounting.refundPatientAdvance, given: advance, fill: typeRefund },
  { name: 'a reversal of patient credit', page: <AccountingAdvances />, question: 'accounting.advances.confirm_reversal', button: 'accounting.advances.reverse',
    sent: () => accounting.reversePatientAdvance, given: advance, fill: typeRefund },
  { name: 'a supplier payment', page: <AccountingOperations />, question: 'accounting.operations.confirm_payment', button: 'accounting.operations.pay', sent: () => accounting.payAccountingSupplierBill,
    given: () => vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([{ id: 'bill-1', supplier_number: 'B-1', total_minor: '900', paid_minor: '0', credited_minor: '0',
      outstanding_minor: '900', due_day: '2026-12-30', supplier: { id: 's', code: 'S', name: 'Supplier' }, payments: [] }]),
    fill: async (actor) => { await screen.findByText('B-1'); return actor.type(document.querySelector<HTMLInputElement>('input[name="supplier-payment-bill-1"]')!, '900'); } },
  { name: 'a processor fee entry', page: <AccountingOperations />, question: 'accounting.reconciliation.confirm_fee', button: 'accounting.reconciliation.prepare_fee',
    sent: () => accounting.prepareProcessorFee, given: statement,
    // #991: the fee field is money now, not minor units - 1.00 against a line of -700 (7.00), and the wire keeps 100.
    sentWith: { amount_minor: '100' },
    fill: async (actor) => { await actor.type(await screen.findByLabelText(new RegExp(t('accounting.reconciliation.fee_amount').replace(/[()]/g, '\\$&'))), '1.00');
      return actor.selectOptions(document.querySelector<HTMLSelectElement>('select[name="fee_branch"]')!, 'branch-1'); } },
  { name: 'the approval of a processor fee', page: <AccountingOperations />, question: 'accounting.reconciliation.confirm_approval', button: 'accounting.reconciliation.approve_fee',
    sent: () => accounting.approveManualAccountingEntry, given: () => { statement(); vi.mocked(accounting.listManualAccountingEntries).mockResolvedValue([{ id: 'entry-1',
      description: `${t('accounting.reconciliation.fee_description')} jan`, reason: 'fee', status: 'draft', effective_day: '2026-01-05', prepared_by: 'someone', approved_by: null }]); } },
  { name: 'reopening a published month', page: <AccountingReports />, question: 'accounting.reports_workspace.confirm_reopen', button: 'accounting.reports_workspace.reopen',
    sent: () => accounting.reopenAccountingPeriod, given: () => {
      vi.mocked(accounting.getPeriodChecklist).mockResolvedValue({ period: { id: 'period-1', status: 'published' }, month_start: '2026-01-01', pending_events: 0, review_events: 0,
        unbalanced_journals: 0, unreconciled_bank_lines: 0, unresolved_cash_differences: 0, pending_approvals: 0,
        stock_allocation_differences: 0, stock_allocation_rows: [], ready: false } as accounting.PeriodChecklist);
      vi.mocked(accounting.getFinancialStatement).mockResolvedValue({ kind: 'trial_balance', from: null, through: '2026-01-31', rows: [], totals: {} } as unknown as accounting.AccountingStatement); },
    fill: async (actor) => { await screen.findByRole('button', { name: t('accounting.reports_workspace.reopen') }); return actor.type(document.querySelector<HTMLInputElement>('input[name="reopen_reason"]')!, 'A late invoice'); } },
  { name: 'the approval of a plan allocation', page: <AccountingAllocations />, question: 'accounting.allocations.confirm_approve', button: 'accounting.allocations.approve',
    sent: () => accounting.approvePlanAllocation, given: () => vi.mocked(accounting.listPlanAllocations).mockResolvedValue([{ id: 'allocation-1', status: 'draft', progress_percent: 100, reason: 'Agreed',
      prepared_by: 'someone', plan: { plan_number: 'TP-1', title: 'Package', patient: person } }] as unknown as accounting.PlanAllocation[]) },
];

describe('the accounting actions that ask first', () => {
  it.each(cases)('$name: nothing is sent on Cancel, and one request on Confirm', async ({ page, question, button, sent, given, fill, sentWith }) => {
    given();
    const actor = userEvent.setup();
    renderPage(page, { user });
    if (fill) await fill(actor);

    await press(actor, button);
    await answerConfirm(actor, t(question), 'cancel');
    expect(sent()).not.toHaveBeenCalled();

    await press(actor, button);
    await answerConfirm(actor, t(question));
    await waitFor(() => expect(sent()).toHaveBeenCalledTimes(1));
    // Where a case names what it sends, the conversion is pinned too - a case that only counts calls proves the button works,
    // not that the field's unit means what the label says.
    if (sentWith) expect(sent()).toHaveBeenCalledWith(expect.objectContaining(sentWith), expect.any(String));
  });
});
