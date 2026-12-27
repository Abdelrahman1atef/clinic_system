import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Input, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';
import * as accounting from '../../api/accounting';
import type { Branch } from '../../api/branches';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useCurrency } from '../../hooks/useCurrency';
import { hasAtMostDigits, toMinor } from '../../utils/currencyUnits';
import { accountingCellText } from '../../utils/accountingCell';

const emptyCsv = 'date,amount,transaction_id,reference\n';
export default function AccountingReconciliation({ accounts, branches }: { accounts: accounting.AccountingChartAccount[]; branches: Branch[] }) {
  const { t, i18n } = useTranslation(); const { can } = usePermissions();
  const { currency, digits } = useCurrency();
  const language = i18n.language;
  // #991: every amount on this screen is the API's integer minor units; the screen shows money.
  const money = (key: string, value: string | null | undefined) => accountingCellText(key, value, currency, language);
  const { confirm, confirmDialog } = useConfirm();
  const [statements, setStatements] = useState<accounting.BankStatement[]>([]);
  const [statementId, setStatementId] = useState(''); const [lines, setLines] = useState<accounting.BankStatementLine[]>([]);
  const [selectedLine, setSelectedLine] = useState(''); const [candidates, setCandidates] = useState<accounting.BankMatchCandidate[]>([]);
  const [accountId, setAccountId] = useState(''); const [statementRef, setStatementRef] = useState(''); const [csv, setCsv] = useState(emptyCsv);
  const [amount, setAmount] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [feeAmount, setFeeAmount] = useState(''); const [feeBranch, setFeeBranch] = useState(''); const [manualEntries, setManualEntries] = useState<accounting.ManualAccountingEntry[]>([]);
  const accountsForRecon = accounts.filter((row) => row.allows_posting && ['bank', 'processor_clearing'].includes(row.source_mapping ?? ''));
  const refresh = async () => { const rows = await accounting.listBankStatements(); setStatements(rows); if (!statementId && rows[0]) setStatementId(rows[0].id); };
  useEffect(() => { void refresh().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))); }, []);
  useEffect(() => { if (!can('accounting', 'prepare') && !can('accounting', 'approve')) return; void accounting.listManualAccountingEntries().then(setManualEntries).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))); }, [can]);
  useEffect(() => { if (!statementId) { setLines([]); return; } void accounting.listBankStatementLines(statementId).then((rows) => { setLines(rows); setSelectedLine(rows.find((line) => line.status !== 'matched')?.id ?? ''); }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))); }, [statementId]);
  useEffect(() => { if (!selectedLine) { setCandidates([]); return; } void accounting.listBankMatchCandidates(selectedLine).then(setCandidates).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))); }, [selectedLine]);
  const importStatement = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(''); try { const result = await accounting.importBankStatement({ account_id: accountId, statement_ref: statementRef, csv }); setStatementId(result.id); setNotice(t('accounting.reconciliation.imported')); await refresh(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); } };
  const match = async (candidate: accounting.BankMatchCandidate) => { if (!selectedLine) return; const line = lines.find((row) => row.id === selectedLine); if (!line) return;
    const remaining = BigInt(line.amount_minor.replace('-', '')) - BigInt(line.matched_minor);
    // #991 review: an amount that is typed but does not parse is NOT an empty field. Falling through to the automatic
    // amount would match the whole remaining balance for something the person never asked for - a control reporting
    // success while doing something else. 1,234.56 pasted from a statement, 12.345, -50 and 12.5.0 all land here.
    const typed = amount.trim();
    if (typed && !hasAtMostDigits(typed, digits)) { setNotice(''); setError(t('accounting.reconciliation.amount_invalid')); return; }
    const value = typed ? BigInt(toMinor(typed, digits)) : (remaining < BigInt(candidate.remaining_minor) ? remaining : BigInt(candidate.remaining_minor));
    if (value <= 0n || value > remaining || value > BigInt(candidate.remaining_minor)) return;
    setBusy(true); setError(''); try { await accounting.matchBankStatementLine(selectedLine, [{ journal_line_id: candidate.journal_line_id, amount_minor: value.toString() }]);
      setNotice(t('accounting.reconciliation.matched')); setAmount(''); setLines(await accounting.listBankStatementLines(statementId)); setCandidates(await accounting.listBankMatchCandidates(selectedLine));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); }
  };
  const createFeeEntry = async (event: FormEvent) => { event.preventDefault(); const line = lines.find((row) => row.id === selectedLine); const feeAccount = accounts.find((row) => row.source_mapping === 'processing_fee_expense');
    if (!line || !feeAccount || !feeBranch || !feeAmount) return;
    // Same shape as the match guard, milder in effect: before this it did nothing at all and the person was left without an
    // answer. Now it says what is wrong.
    if (!hasAtMostDigits(feeAmount, digits)) { setNotice(''); setError(t('accounting.reconciliation.amount_invalid')); return; }
    if (!(await confirm(t('accounting.reconciliation.confirm_fee')))) return;
    const feeMinor = toMinor(feeAmount, digits);
    if (BigInt(feeMinor) > BigInt(line.amount_minor.replace('-', ''))) { setError(t('accounting.reconciliation.fee_exceeds_line')); return; }
    setBusy(true); setError(''); try { await accounting.prepareProcessorFee({ branch_id: feeBranch, effective_day: line.transaction_day.slice(0, 10),
      processor_account_id: line.account_id, fee_account_id: feeAccount.id, amount_minor: String(feeMinor),
      reference: line.reference ?? line.transaction_id ?? String(line.line_number), reason: t('accounting.reconciliation.fee_reason') }, crypto.randomUUID());
      setManualEntries(await accounting.listManualAccountingEntries()); setNotice(t('accounting.reconciliation.fee_prepared')); setFeeAmount('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); }
  };
  const approveFeeEntry = async (id: string) => { if (!(await confirm(t('accounting.reconciliation.confirm_approval')))) return; setBusy(true); setError(''); try {
    await accounting.approveManualAccountingEntry(id); setManualEntries(await accounting.listManualAccountingEntries()); setNotice(t('accounting.reconciliation.fee_approved'));
  } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); } };
  return <Card className="space-y-4 p-4" aria-labelledby="accounting-reconciliation-title">
    <h2 id="accounting-reconciliation-title" className="font-semibold">{t('accounting.reconciliation.title')}</h2>
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {can('accounting', 'prepare') && <form className="grid gap-3 md:grid-cols-2" onSubmit={(event) => void importStatement(event)}>
      <Select name="reconciliation_account" label={t('accounting.reconciliation.account')} value={accountId} onChange={(event) => setAccountId(event.target.value)} required
        options={[{ value: '', label: t('accounting.reconciliation.choose_account') }, ...accountsForRecon.map((row) => ({ value: row.id, label: `${row.code} · ${row.name_en}` }))]} />
      <Input name="statement_ref" label={t('accounting.reconciliation.reference')} value={statementRef} onChange={(event) => setStatementRef(event.target.value)} required />
      <Textarea className="font-mono text-sm md:col-span-2" name="csv" label={t('accounting.reconciliation.csv')} value={csv} onChange={(event) => setCsv(event.target.value)} required />
      <div><Button type="submit" disabled={busy || !accountId}>{t('accounting.reconciliation.import')}</Button></div>
    </form>}
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2"><Select name="statement" label={t('accounting.reconciliation.statement')} value={statementId} onChange={(event) => setStatementId(event.target.value)}
        options={[{ value: '', label: t('accounting.reconciliation.choose_statement') }, ...statements.map((row) => ({ value: row.id, label: `${row.statement_ref} · ${row.unmatched_count} · ${row.partial_count}` }))]} />
        <div className="overflow-x-auto"><Table numbered={false}><TableHead><TableRow><TableHeaderCell>{t('accounting.reconciliation.date')}</TableHeaderCell><TableHeaderCell>{t('accounting.reconciliation.amount')}</TableHeaderCell><TableHeaderCell>{t('accounting.reconciliation.status')}</TableHeaderCell></TableRow></TableHead>
        <TableBody>{lines.map((line) => <TableRow key={line.id}><TableCell><Button variant="ghost" size="sm" className="h-auto px-0 py-0 underline" onClick={() => setSelectedLine(line.id)} aria-pressed={selectedLine === line.id}>{line.transaction_day.slice(0, 10)} · {line.reference ?? line.description ?? line.line_number}</Button></TableCell><TableCell><bdi>{money('amount_minor', line.amount_minor)}</bdi></TableCell><TableCell>{t(`accounting.reconciliation.${line.status}`)}</TableCell></TableRow>)}</TableBody></Table>
        {lines.length === 0 && <p className="py-3 text-sm">{t('accounting.reconciliation.empty')}</p>}</div></div>
      <div className="space-y-2"><h3 className="font-medium">{t('accounting.reconciliation.candidates')}</h3>
        <Input name="match_amount" label={t('accounting.reconciliation.amount')} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" />
        {candidates.length === 0 ? <p className="py-3 text-sm">{t('accounting.reconciliation.no_candidates')}</p> : <ul className="space-y-2">{candidates.map((candidate) => <li key={candidate.journal_line_id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
          <span>{candidate.effective_day.slice(0, 10)} · {candidate.event_kind} · {t('accounting.reconciliation.remaining')}: <bdi>{money('remaining_minor', candidate.remaining_minor)}</bdi></span>
          {can('accounting', 'reconcile') && <Button type="button" disabled={busy || !selectedLine} onClick={() => void match(candidate)}>{t('accounting.reconciliation.match')}</Button>}
        </li>)}</ul>}
      </div>
    </div>
    {selectedLine && accounts.find((row) => row.id === lines.find((line) => line.id === selectedLine)?.account_id)?.source_mapping === 'processor_clearing' && <section className="space-y-3 border-t pt-4">
      <h3 className="font-medium">{t('accounting.reconciliation.fees_title')}</h3>
      {can('accounting', 'prepare') && <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void createFeeEntry(event)}>
        <Input name="processor_fee_minor" label={t('accounting.reconciliation.fee_amount')} value={feeAmount} onChange={(event) => setFeeAmount(event.target.value)} inputMode="decimal" required />
        <Select name="fee_branch" label={t('accounting.reconciliation.branch')} value={feeBranch} onChange={(event) => setFeeBranch(event.target.value)} required
          options={[{ value: '', label: t('accounting.reconciliation.choose_branch') }, ...branches.map((branch) => ({ value: branch.id, label: branch.name }))]} />
        <div className="self-end"><Button type="submit" disabled={busy || !feeAmount || !feeBranch || !accounts.some((row) => row.source_mapping === 'processing_fee_expense')}>{t('accounting.reconciliation.prepare_fee')}</Button></div>
      </form>}
      {manualEntries.filter((entry) => entry.description.startsWith(t('accounting.reconciliation.fee_description'))).map((entry) => <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
        <span>{entry.effective_day.slice(0, 10)} · {entry.description} · {t(`accounting.reconciliation.entry_${entry.status}`)}</span>
        {entry.status === 'draft' && can('accounting', 'approve') && <Button type="button" disabled={busy} onClick={() => void approveFeeEntry(entry.id)}>{t('accounting.reconciliation.approve_fee')}</Button>}
      </div>)}
    </section>}
  </Card>;
}
