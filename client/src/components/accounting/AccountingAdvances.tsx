import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton } from '../ui';
import * as accounting from '../../api/accounting';
import * as patientsApi from '../../api/patients';
import * as invoicesApi from '../../api/invoices';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useCurrency } from '../../hooks/useCurrency';

export default function AccountingAdvances() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { confirm, confirmDialog } = useConfirm();
  const { step: moneyStep } = useCurrency();
  const [items, setItems] = useState<accounting.PatientAdvanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [patientQuery, setPatientQuery] = useState('');
  const [patients, setPatients] = useState<patientsApi.Patient[]>([]);
  const [patientId, setPatientId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'card' | 'bank_transfer' | 'other'>('cash');
  const [destinations, setDestinations] = useState<Record<string, invoicesApi.InvoiceSummary[]>>({});
  const [selectedInvoice, setSelectedInvoice] = useState<Record<string, string>>({});
  const [movementAmount, setMovementAmount] = useState<Record<string, string>>({});

  const reload = useCallback(async () => {
    setLoading(true);
    try { setItems(await accounting.listPatientAdvances()); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.advances.load_error')); }
    finally { setLoading(false); }
  }, [t]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    let active = true;
    if (patientQuery.trim().length < 2) { setPatients([]); return () => { active = false; }; }
    const timer = window.setTimeout(() => void patientsApi.search(patientQuery.trim()).then((rows) => { if (active) setPatients(rows); })
      .catch(() => { if (active) setPatients([]); }), 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [patientQuery]);

  async function run(action: () => Promise<unknown>, successKey: string) {
    setSaving(true); setError(''); setNotice('');
    try { await action(); setNotice(t(successKey)); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.advances.action_error')); }
    finally { setSaving(false); }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!patientId || !amount) return;
    await run(() => accounting.createPatientAdvance(patientId, { amount, payment_method: method }, crypto.randomUUID()), 'accounting.advances.receipt_success');
    setAmount(''); setPatientId(''); setPatientQuery('');
  }

  async function loadInvoices(advance: accounting.PatientAdvanceRecord) {
    try {
      const page = await invoicesApi.list({ patient_id: advance.patient_id, take: 50 });
      const eligible = page.items.filter((invoice) => ['issued', 'partially_paid', 'overdue'].includes(invoice.status));
      setDestinations((current) => ({ ...current, [advance.id]: eligible }));
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.advances.load_error')); }
  }

  return <div className="space-y-4">
    <PageHeader title={t('accounting.advances.title')} />
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {can('payments', 'create') && <Card className="space-y-3 p-4">
      <h2 className="font-semibold">{t('accounting.advances.receive')}</h2>
      <form onSubmit={(event) => void create(event)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input name="patient_search" label={t('accounting.advances.patient')} value={patientQuery} onChange={(event) => { setPatientQuery(event.target.value); setPatientId(''); }} required />
        <Select name="patient_id" label={t('accounting.advances.select_patient')} value={patientId} onChange={(event) => setPatientId(event.target.value)}
          options={[{ value: '', label: t('accounting.advances.choose_patient') }, ...patients.map((patient) => ({ value: patient.id, label: `${patient.patient_number} · ${patient.first_name} ${patient.last_name}` }))]} />
        <Input name="amount" label={t('accounting.advances.amount')} type="number" min={moneyStep} step={moneyStep} value={amount} onChange={(event) => setAmount(event.target.value)} required />
        <Select name="payment_method" label={t('accounting.advances.method')} value={method} onChange={(event) => setMethod(event.target.value as typeof method)}
          options={['cash', 'card', 'bank_transfer', 'other'].map((value) => ({ value, label: t(`accounting.advances.methods.${value}`) }))} />
        <div><Button type="submit" disabled={saving || !patientId}>{saving ? t('common.saving') : t('accounting.advances.receive_action')}</Button></div>
      </form>
    </Card>}
    <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.advances.history')}</h2>
      {loading ? <Skeleton className="h-24" /> : items.length === 0 ? <p>{t('accounting.advances.empty')}</p> : <ul className="space-y-3">
        {items.map((item) => <li key={item.id} className="rounded border p-3">
          <div className="flex flex-wrap justify-between gap-3">
            <div><p className="font-medium">{item.receipt_number} · {item.patient.patient_number} · {item.patient.first_name} {item.patient.last_name}</p>
              <p className="text-sm">{t('accounting.advances.receipt_summary', { amount: item.amount, available: item.available, date: item.received_on, method: t(`accounting.advances.methods.${item.payment_method}`) })}</p>
              <p className="text-sm">{t('accounting.advances.movement_summary', { applied: item.applied, refunded: item.refunded, reversed: item.reversed })}</p>
            </div>
            <span className="text-sm" role="status">{t('accounting.advances.posting_status', { status: t(`accounting.advances.posting_${item.posting_status}`) })}
              {item.posting_error_code ? ` · ${item.posting_error_code}` : ''}</span>
          </div>
          {Number(item.available) > 0 && <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {can('payments', 'create') && <>
              <Button type="button" onClick={() => void loadInvoices(item)} disabled={saving}>{t('accounting.advances.load_invoices')}</Button>
              {destinations[item.id] && <Select name={`invoice-${item.id}`} label={t('accounting.advances.invoice')} value={selectedInvoice[item.id] ?? ''}
                onChange={(event) => setSelectedInvoice((current) => ({ ...current, [item.id]: event.target.value }))}
                options={[{ value: '', label: t('accounting.advances.choose_invoice') }, ...destinations[item.id].map((invoice) => ({ value: invoice.id, label: `${invoice.invoice_number ?? invoice.id} · ${invoice.patient.name}` }))]} />}
              {destinations[item.id] && <Input name={`apply-amount-${item.id}`} label={t('accounting.advances.apply_amount')} value={movementAmount[item.id] ?? ''}
                onChange={(event) => setMovementAmount((current) => ({ ...current, [item.id]: event.target.value }))} />}
              {destinations[item.id] && <Button type="button" disabled={saving || !selectedInvoice[item.id] || !movementAmount[item.id]}
                onClick={() => void run(() => accounting.applyPatientAdvance(item.id, { invoice_id: selectedInvoice[item.id], amount: movementAmount[item.id] }, crypto.randomUUID()), 'accounting.advances.apply_success')}>{t('accounting.advances.apply')}</Button>}
            </>}
            {can('payments', 'refund') && <>
              <Input name={`refund-amount-${item.id}`} label={t('accounting.advances.refund_amount')} value={movementAmount[`refund:${item.id}`] ?? ''}
                onChange={(event) => setMovementAmount((current) => ({ ...current, [`refund:${item.id}`]: event.target.value }))} />
              <Button type="button" disabled={saving || !movementAmount[`refund:${item.id}`]}
                onClick={async () => (await confirm(t('accounting.advances.confirm_refund'))) && void run(() => accounting.refundPatientAdvance(item.id,
                  { amount: movementAmount[`refund:${item.id}`], payment_method: item.payment_method as 'cash' | 'card' | 'bank_transfer' | 'other', reason: t('accounting.advances.default_reason') }, crypto.randomUUID()), 'accounting.advances.refund_success')}>{t('accounting.advances.refund')}</Button>
              <Button type="button" disabled={saving || !movementAmount[`refund:${item.id}`]}
                onClick={async () => (await confirm(t('accounting.advances.confirm_reversal'))) && void run(() => accounting.reversePatientAdvance(item.id,
                  { amount: movementAmount[`refund:${item.id}`], reason: t('accounting.advances.reversal_reason') }, crypto.randomUUID()), 'accounting.advances.reversal_success')}>{t('accounting.advances.reverse')}</Button>
            </>}
          </div>}
          <details className="mt-3"><summary className="cursor-pointer">{t('accounting.advances.audit_history')}</summary>
            <ul className="mt-2 space-y-1 text-sm">{item.applications.map((movement) => <li key={movement.id}>
              {t('accounting.advances.applied')}: {movement.amount} · <Link className="text-primary underline" to={`/billing/invoices/${movement.invoice_id}`}>{movement.invoice_number}</Link> · {movement.applied_on}
            </li>)}{item.refunds.map((movement) => <li key={movement.id}>{t('accounting.advances.refunded')}: {movement.amount} · {movement.reason} · {movement.refunded_on}</li>)}
              {item.reversals.map((movement) => <li key={movement.id}>{t('accounting.advances.reversed')}: {movement.amount} · {movement.reason} · {movement.reversed_on}</li>)}</ul>
          </details>
        </li>)}
      </ul>}
    </Card>
  </div>;
}
