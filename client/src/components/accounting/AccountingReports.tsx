import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Checkbox, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useCurrency } from '../../hooks/useCurrency';
import { useAccountantView } from '../../hooks/useAccountantView';
import { accountingCellText, visibleAccountingColumns } from '../../utils/accountingCell';
import { saveBlob } from '../../utils/download';
import * as accounting from '../../api/accounting';

const currentMonth = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`; };
const monthEnd = (month: string) => { const [year, number] = month.split('-').map(Number); return new Date(Date.UTC(year, number, 0)).toISOString().slice(0,10); };

export default function AccountingReports() {
  const { t, i18n } = useTranslation(); const { can } = usePermissions();
  const { currency } = useCurrency();
  const { fullBook, toggle: toggleFullBook } = useAccountantView();
  const language = i18n.language;
  const { confirm, confirmDialog } = useConfirm();
  const [month, setMonth] = useState(currentMonth()); const [from, setFrom] = useState(currentMonth()); const [through, setThrough] = useState(monthEnd(currentMonth()));
  const [kind, setKind] = useState<accounting.AccountingStatementKind>('trial_balance');
  const [checklist, setChecklist] = useState<accounting.PeriodChecklist | null>(null); const [report, setReport] = useState<accounting.AccountingStatement | null>(null);
  const [reason, setReason] = useState(''); const [loading, setLoading] = useState(true); const [working, setWorking] = useState(false); const [error, setError] = useState('');
  const reload = useCallback(async () => {
    setLoading(true); setError('');
    try { const [nextChecklist, nextReport] = await Promise.all([accounting.getPeriodChecklist(month), accounting.getFinancialStatement(kind, through, from)]);
      setChecklist(nextChecklist); setReport(nextReport); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t('accounting.reports_workspace.load_error')); }
    finally { setLoading(false); }
  }, [from, kind, month, through, t]);
  useEffect(() => { void reload(); }, [reload]);

  async function closePeriod() {
    if (!checklist?.ready || !(await confirm(t('accounting.reports_workspace.confirm_close')))) return;
    setWorking(true); setError('');
    try { await accounting.closeAccountingPeriod(month); await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t('accounting.reports_workspace.action_error')); }
    finally { setWorking(false); }
  }
  async function reopenPeriod() {
    if (!reason.trim() || !(await confirm(t('accounting.reports_workspace.confirm_reopen')))) return;
    setWorking(true); setError('');
    try { await accounting.reopenAccountingPeriod(month, reason); setReason(''); await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t('accounting.reports_workspace.action_error')); }
    finally { setWorking(false); }
  }
  async function exportReport() {
    setWorking(true); setError('');
    try { saveBlob(await accounting.downloadFinancialStatement(kind, through, from), `accounting-${kind}-${through}.csv`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t('accounting.reports_workspace.export_error')); }
    finally { setWorking(false); }
  }

  return <div className="space-y-4">
    <PageHeader title={t('accounting.reports_workspace.title')} />
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}
    <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <Input name="accounting_month" type="month" label={t('accounting.reports_workspace.month')} value={month.slice(0,7)} onChange={(event) => {
        const nextMonth = `${event.target.value}-01`; setMonth(nextMonth); setFrom(nextMonth); setThrough(monthEnd(nextMonth));
      }} />
      <Input name="report_from" type="date" label={t('accounting.reports_workspace.from')} value={from} max={through} onChange={(event) => setFrom(event.target.value)} />
      <Input name="report_through" type="date" label={t('accounting.reports_workspace.through')} value={through} min={from} onChange={(event) => setThrough(event.target.value)} />
      <Select name="statement_kind" label={t('accounting.reports_workspace.statement')} value={kind} onChange={(event) => setKind(event.target.value as accounting.AccountingStatementKind)} options={[
        { value: 'trial_balance', label: t('accounting.reports_workspace.trial_balance') }, { value: 'income_statement', label: t('accounting.reports_workspace.income_statement') },
        { value: 'balance_sheet', label: t('accounting.reports_workspace.balance_sheet') }, { value: 'direct_cash_flow', label: t('accounting.reports_workspace.direct_cash_flow') },
        { value: 'branch_profitability', label: t('accounting.reports_workspace.branch_profitability') },
        { value: 'receivable_aging', label: t('accounting.reports_workspace.receivable_aging') }, { value: 'payable_aging', label: t('accounting.reports_workspace.payable_aging') },
        { value: 'cost_allocation_detail', label: t('accounting.reports_workspace.cost_allocation_detail') },
        { value: 'service_profitability', label: t('accounting.reports_workspace.service_profitability') },
        { value: 'doctor_profitability', label: t('accounting.reports_workspace.doctor_profitability') },
        { value: 'department_profitability', label: t('accounting.reports_workspace.department_profitability') },
      ]} />
      <div className="flex items-end gap-2"><Button type="button" disabled={loading || working} onClick={() => void reload()}>{t('accounting.reports_workspace.refresh')}</Button>
        {can('accounting','export') && <Button type="button" variant="secondary" disabled={!report || working} onClick={() => void exportReport()}>{t('accounting.reports_workspace.export')}</Button>}</div>
    </Card>
    {loading ? <Skeleton className="h-40" /> : <>
      {checklist && <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{t('accounting.reports_workspace.close_checklist')}</h2>
          <span role="status" className={checklist.ready ? 'text-success-text' : 'text-warning-text'}>{t(checklist.ready ? 'accounting.reports_workspace.ready' : 'accounting.reports_workspace.needs_review')}</span></div>
        <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-7">
          {(['pending_events','review_events','unbalanced_journals','unreconciled_bank_lines','unresolved_cash_differences','pending_approvals','stock_allocation_differences'] as const).map((key) => <div key={key}><dt>{t(`accounting.reports_workspace.${key}`)}</dt><dd className="font-semibold">{checklist[key]}</dd></div>)}
        </dl>
        {/* 079 WP-16 T101-02: the count alone is a wall - the one thing that clears it is placing the stock, so the screen has to say which stock. */}
        {checklist.stock_allocation_differences > 0 && <p role="alert" className="text-sm text-warning-text">
          {t('accounting.reports_workspace.stock_allocation_difference', { count: checklist.stock_allocation_differences })}
        </p>}
        <div className="flex flex-wrap items-end gap-2">{can('accounting','close') && <Button type="button" disabled={!checklist.ready || working || checklist.period?.status === 'published'} onClick={() => void closePeriod()}>{t('accounting.reports_workspace.close')}</Button>}
          {can('accounting','reopen') && checklist.period?.status === 'published' && <><Input name="reopen_reason" label={t('accounting.reports_workspace.reopen_reason')} value={reason} onChange={(event) => setReason(event.target.value)} required />
            <Button type="button" variant="secondary" disabled={working || reason.trim().length < 3} onClick={() => void reopenPeriod()}>{t('accounting.reports_workspace.reopen')}</Button></>}</div>
      </Card>}
      {report && <Card className="overflow-x-auto p-4"><h2 className="mb-3 font-semibold">{t(`accounting.reports_workspace.${kind}`)} · {report.from ?? t('accounting.reports_workspace.all_time')} – {report.through}</h2>
        {/* #991: the identifiers belong in the export; the screen shows money unless the reader asks for the full book. */}
        <Checkbox name="accounting_full_book" className="mb-3" label={t('accounting.reports_workspace.full_book')} hint={t('accounting.reports_workspace.full_book_hint')} checked={fullBook} onChange={() => toggleFullBook()} />
        {report.rows.length ? <Table numbered={false}><TableHead><TableRow>{visibleAccountingColumns(Object.keys(report.rows[0]), fullBook).map((key) => <TableHeaderCell key={key}>{t(`accounting.reports_workspace.columns.${key}`, { defaultValue: key })}</TableHeaderCell>)}</TableRow></TableHead>
          <TableBody>{report.rows.map((row,index) => <TableRow key={`${row.account_id ?? row.dimension_id ?? row.line_id ?? row.code}-${index}`}>{visibleAccountingColumns(Object.keys(row), fullBook).map((key) => <TableCell key={key}>
            {Array.isArray(row[key]) ? <details><summary>{t('accounting.reports_workspace.allocation_lines', { count: (row[key] as unknown[]).length })}</summary><ul className="list-disc ps-5">{(row[key] as Array<{ dimension_id: string; dimension_name: string; amount_minor: string }>).map((allocation,index) => <li key={`${allocation.dimension_id}-${index}`}>
              <bdi>{allocation.dimension_name}: {accountingCellText('amount_minor', allocation.amount_minor, currency, language)}</bdi></li>)}</ul></details> : <bdi>{accountingCellText(key, row[key], currency, language)}</bdi>}
          </TableCell>)}</TableRow>)}</TableBody></Table>
          : <p role="status">{t('accounting.reports_workspace.empty')}</p>}
        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2">{Object.entries(report.totals).map(([key,value]) => <div key={key}><dt className="text-sm">{t(`accounting.reports_workspace.totals.${key}`, { defaultValue: key })}</dt><dd className="font-semibold"><bdi>{accountingCellText(key, value, currency, language)}</bdi></dd></div>)}</dl>
      </Card>}
    </>}
  </div>;
}
