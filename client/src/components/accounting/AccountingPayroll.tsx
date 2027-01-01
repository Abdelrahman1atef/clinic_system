import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import * as accounting from '../../api/accounting';
import * as providersApi from '../../api/providers';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useCurrency } from '../../hooks/useCurrency';
import { localToday } from '../../utils/date';
import { hasAtMostDigits, toMinor } from '../../utils/currencyUnits';
import { accountingCellText } from '../../utils/accountingCell';

export default function AccountingPayroll() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { currency, digits } = useCurrency();
  const language = i18n.language;
  const { confirm, confirmDialog } = useConfirm();
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [batches, setBatches] = useState<accounting.PayrollBatch[]>([]);
  const [providerId, setProviderId] = useState('');
  // The clinic's own day, not UTC's (#1221): at 00:30 on the 1st in Cairo, UTC is still the previous month, so a period taken from the UTC month opened the one before.
  const [period, setPeriod] = useState(localToday().slice(0, 7) + '-01');
  const [componentKey, setComponentKey] = useState('');
  const [amountMinor, setAmountMinor] = useState('');
  const [rows, setRows] = useState<accounting.PayrollImportLine[]>([]);
  const [preview, setPreview] = useState<accounting.PayrollRowResult[] | null>(null);
  const [compensationType, setCompensationType] = useState<'fixed' | 'percentage'>('fixed');
  const [fixedMinor, setFixedMinor] = useState('');
  const [rate, setRate] = useState('');
  const [basis, setBasis] = useState<'net_earned' | 'allocated_collections'>('net_earned');
  const [effectiveFrom, setEffectiveFrom] = useState(period);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const writable = can('accounting_payroll', 'prepare');
  const reload = useCallback(async () => {
    try {
      const [batchRows, providerRows] = await Promise.all([accounting.listPayrollBatches(), providersApi.list()]);
      setBatches(batchRows); setProviders(providerRows); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.payroll.load_error')); }
    finally { setLoading(false); }
  }, [t]);
  useEffect(() => { void reload(); }, [reload]);
  const selectedProvider = providers.find((provider) => provider.id === providerId);

  async function saveCompensation(event: FormEvent) {
    event.preventDefault(); if (!selectedProvider || !reason.trim()) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await accounting.setPayrollCompensation({ provider_id: selectedProvider.id, effective_from: effectiveFrom, component: compensationType,
        ...(compensationType === 'fixed' ? { fixed_minor: String(toMinor(fixedMinor, digits)) } : { rate_basis_points: Number(rate), basis }), reason: reason.trim() });
      setNotice(t('accounting.payroll.compensation_saved')); setReason('');
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.payroll.save_error')); }
    finally { setSaving(false); }
  }

  function addRow() {
    if (!selectedProvider || !componentKey.trim() || !hasAtMostDigits(amountMinor, digits)) return;
    setRows((items) => [...items, { provider_id: selectedProvider.id, branch_id: selectedProvider.branch_id, component_key: componentKey.trim(), amount_minor: String(toMinor(amountMinor, digits)) }]);
    setAmountMinor('');
    setComponentKey(''); setAmountMinor(''); setPreview(null);
  }

  async function showPreview() {
    if (!rows.length) return;
    setSaving(true); setError(''); setNotice('');
    try { setPreview((await accounting.previewPayroll(period, rows)).rows); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.payroll.preview_error')); }
    finally { setSaving(false); }
  }

  async function apply() {
    if (!preview || !rows.length || !(await confirm(t('accounting.payroll.confirm_apply')))) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await accounting.applyPayroll(period, rows, crypto.randomUUID());
      setNotice(t('accounting.payroll.applied')); setRows([]); setPreview(null); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.payroll.apply_error')); }
    finally { setSaving(false); }
  }

  return <div className="space-y-4">
    <PageHeader title={t('accounting.payroll.title')} />
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {loading ? <Skeleton className="h-24" /> : <>
      {writable && <>
        <Card className="space-y-3 p-4">
          <h2 className="font-semibold">{t('accounting.payroll.compensation')}</h2>
          <form onSubmit={(event) => void saveCompensation(event)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select name="payroll_provider" label={t('accounting.payroll.provider')} value={providerId} onChange={(event) => setProviderId(event.target.value)}
              options={[{ value: '', label: t('accounting.payroll.choose_provider') }, ...providers.map((provider) => ({ value: provider.id, label: `${provider.first_name} ${provider.last_name}` }))]} />
            <Input name="payroll_effective_from" label={t('accounting.payroll.effective_from')} type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} required />
            <Select name="payroll_component" label={t('accounting.payroll.component')} value={compensationType} onChange={(event) => setCompensationType(event.target.value as typeof compensationType)}
              options={[{ value: 'fixed', label: t('accounting.payroll.fixed') }, { value: 'percentage', label: t('accounting.payroll.percentage') }]} />
            {compensationType === 'fixed' ? <Input name="payroll_fixed_minor" label={t('accounting.payroll.fixed_minor')} value={fixedMinor} onChange={(event) => setFixedMinor(event.target.value)} inputMode="decimal" required /> : <>
              <Input name="payroll_rate" label={t('accounting.payroll.rate_basis_points')} type="number" min="1" max="10000" value={rate} onChange={(event) => setRate(event.target.value)} required />
              <Select name="payroll_basis" label={t('accounting.payroll.basis')} value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}
                options={[{ value: 'net_earned', label: t('accounting.payroll.net_earned') }, { value: 'allocated_collections', label: t('accounting.payroll.allocated_collections') }]} />
            </>}
            <Input name="payroll_reason" label={t('accounting.payroll.reason')} value={reason} onChange={(event) => setReason(event.target.value)} required />
            <div className="self-end"><Button type="submit" disabled={saving || !selectedProvider || !reason.trim()}>{t('accounting.payroll.save_compensation')}</Button></div>
          </form>
        </Card>
        <Card className="space-y-3 p-4">
          <h2 className="font-semibold">{t('accounting.payroll.import')}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Input name="payroll_period" label={t('accounting.payroll.period')} type="date" value={period} onChange={(event) => { setPeriod(event.target.value); setPreview(null); }} />
            <Select name="import_provider" label={t('accounting.payroll.provider')} value={providerId} onChange={(event) => setProviderId(event.target.value)}
              options={[{ value: '', label: t('accounting.payroll.choose_provider') }, ...providers.map((provider) => ({ value: provider.id, label: `${provider.first_name} ${provider.last_name}` }))]} />
            <Input name="component_key" label={t('accounting.payroll.component_key')} value={componentKey} onChange={(event) => setComponentKey(event.target.value)} />
            <Input name="amount_minor" label={t('accounting.payroll.amount_minor')} value={amountMinor} onChange={(event) => setAmountMinor(event.target.value)} inputMode="decimal" />
          </div>
          <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" disabled={!selectedProvider || !componentKey || !hasAtMostDigits(amountMinor, digits)} onClick={addRow}>{t('accounting.payroll.add_row')}</Button>
            <Button type="button" variant="secondary" disabled={saving || !rows.length} onClick={() => void showPreview()}>{t('accounting.payroll.preview')}</Button>
            {preview && <Button type="button" disabled={saving} onClick={() => void apply()}>{t('accounting.payroll.apply')}</Button>}</div>
          {rows.length > 0 && <p className="text-sm">{t('accounting.payroll.staged_rows', { count: rows.length })}</p>}
          {preview && <div className="overflow-x-auto"><Table numbered={false}><TableHead><TableRow><TableHeaderCell>{t('accounting.payroll.component_key')}</TableHeaderCell><TableHeaderCell>{t('accounting.payroll.amount_minor')}</TableHeaderCell><TableHeaderCell>{t('accounting.payroll.expected_minor')}</TableHeaderCell><TableHeaderCell>{t('accounting.payroll.outcome')}</TableHeaderCell></TableRow></TableHead>
            <TableBody>{preview.map((row, index) => <TableRow key={`${row.component_key}-${index}`}><TableCell>{row.component_key}</TableCell><TableCell><bdi>{accountingCellText('amount_minor', row.amount_minor, currency, language)}</bdi></TableCell><TableCell><bdi>{row.expected_minor ? accountingCellText('expected_minor', row.expected_minor, currency, language) : '—'}</bdi></TableCell><TableCell>{t(`accounting.payroll.outcomes.${row.outcome}`, { defaultValue: row.outcome })}</TableCell></TableRow>)}</TableBody></Table></div>}
        </Card>
      </>}
      <Card className="space-y-3 overflow-x-auto p-4"><h2 className="font-semibold">{t('accounting.payroll.history')}</h2>
        {batches.length === 0 ? <p>{t('accounting.payroll.empty')}</p> : <Table numbered={false}><TableHead><TableRow><TableHeaderCell>{t('accounting.payroll.period')}</TableHeaderCell><TableHeaderCell>{t('accounting.payroll.batch')}</TableHeaderCell><TableHeaderCell>{t('accounting.payroll.rows')}</TableHeaderCell><TableHeaderCell>{t('accounting.payroll.outcome')}</TableHeaderCell></TableRow></TableHead>
          <TableBody>{batches.map((batch) => <TableRow key={batch.id}><TableCell>{batch.period_start.slice(0, 10)}</TableCell><TableCell><bdi>{batch.batch_key}</bdi></TableCell><TableCell>{batch.rows.length}</TableCell><TableCell>{batch.rows.map((row) => `${row.component_key}: ${t(`accounting.payroll.outcomes.${row.outcome}`, { defaultValue: row.outcome })}`).join(' · ')}</TableCell></TableRow>)}</TableBody></Table>}
      </Card>
    </>}
  </div>;
}
