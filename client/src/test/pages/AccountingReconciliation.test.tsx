import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import AccountingReconciliation from '../../components/accounting/AccountingReconciliation';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listBankStatements: vi.fn(), listBankStatementLines: vi.fn(), listBankMatchCandidates: vi.fn(),
  matchBankStatementLine: vi.fn(), listManualAccountingEntries: vi.fn(),
}));
afterEach(() => vi.restoreAllMocks());

const user = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:prepare', 'accounting:reconcile', 'accounting:approve'] };
const accounts = [{ id: 'bank-1', code: '1010', name: 'Bank', name_ar: 'البنك', category: 'asset', allows_posting: true, source_mapping: 'bank', balance_minor: '0' }];
const branches = [{ id: 'branch-1', name: 'Main' }];
const statement = { id: 'statement-1', statement_ref: 'ST-1', account_id: 'bank-1', unmatched_count: 1, partial_count: 0 };
const line = { id: 'line-1', account_id: 'bank-1', line_number: 1, transaction_id: 'T-1', transaction_day: '2026-12-01',
  amount_minor: '12000', reference: 'REF-1', description: 'Deposit', status: 'unmatched' as const, matched_minor: '0' };
const candidate = { journal_line_id: 'journal-line-1', journal_id: 'journal-1', effective_day: '2026-12-01',
  debit_minor: '12000', credit_minor: '0', remaining_minor: '12000', event_kind: 'payment' };

/**
 * #991 review finding: an amount that is typed but does not parse used to fall into the same branch as an empty field, so
 * the match was created for the automatic amount - the whole remaining balance - while the screen showed something else.
 * A control that reports success while doing something other than what was typed is the worst shape a money screen has.
 */
it('refuses an amount it cannot read instead of matching the whole remainder', async () => {
  vi.mocked(accounting.listBankStatements).mockResolvedValue([statement] as unknown as accounting.BankStatement[]);
  vi.mocked(accounting.listBankStatementLines).mockResolvedValue([line] as unknown as accounting.BankStatementLine[]);
  vi.mocked(accounting.listBankMatchCandidates).mockResolvedValue([candidate] as unknown as accounting.BankMatchCandidate[]);
  vi.mocked(accounting.listManualAccountingEntries).mockResolvedValue([]);
  vi.mocked(accounting.matchBankStatementLine).mockResolvedValue({ line_id: 'line-1', status: 'matched', matched_minor: '12000', amount_minor: '12000' });
  await switchLanguage('en');
  renderPage(<AccountingReconciliation accounts={accounts as unknown as accounting.AccountingChartAccount[]} branches={branches as never} />, { user });

  const amountInput = await screen.findByLabelText('Amount');
  await userEvent.setup().type(amountInput, '12.5.0');
  await userEvent.setup().click(screen.getAllByRole('button', { name: 'Match' })[0]);

  // Nothing was matched, and the screen said why instead of silently matching the remainder.
  await waitFor(() => expect(screen.getByText(/Enter an amount/i)).toBeInTheDocument());
  expect(accounting.matchBankStatementLine).not.toHaveBeenCalled();
});

/**
 * Review nit on #1003, and it is the same class as the finding: after a successful match the screen said "Matched", and a
 * refused amount left that notice standing beside the refusal - a screen telling two contradictory things at once.
 */
it('takes the success notice down when it refuses the next amount', async () => {
  vi.mocked(accounting.listBankStatements).mockResolvedValue([statement] as unknown as accounting.BankStatement[]);
  vi.mocked(accounting.listBankStatementLines).mockResolvedValue([line] as unknown as accounting.BankStatementLine[]);
  vi.mocked(accounting.listBankMatchCandidates).mockResolvedValue([candidate] as unknown as accounting.BankMatchCandidate[]);
  vi.mocked(accounting.listManualAccountingEntries).mockResolvedValue([]);
  vi.mocked(accounting.matchBankStatementLine).mockResolvedValue({ line_id: 'line-1', status: 'matched', matched_minor: '12000', amount_minor: '12000' });
  await switchLanguage('en');
  renderPage(<AccountingReconciliation accounts={accounts as unknown as accounting.AccountingChartAccount[]} branches={branches as never} />, { user });
  const actor = userEvent.setup();

  const amountInput = await screen.findByLabelText('Amount');
  await actor.type(amountInput, '120.00');
  await actor.click(screen.getAllByRole('button', { name: 'Match' })[0]);
  expect(await screen.findByText('Matched')).toBeInTheDocument();

  await actor.type(screen.getByLabelText('Amount'), '12.5.0');
  await actor.click(screen.getAllByRole('button', { name: 'Match' })[0]);
  await waitFor(() => expect(screen.getByText(/Enter an amount/i)).toBeInTheDocument());
  expect(screen.queryByText('Matched')).not.toBeInTheDocument();
});
