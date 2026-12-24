import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton } from '../ui';
import * as accounting from '../../api/accounting';
import * as invoicesApi from '../../api/invoices';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import * as insurerPayments from '../../api/insurer-payments';
import { useCurrency } from '../../hooks/useCurrency';
import { fromMinor, toMinor } from '../../utils/currencyUnits';

const invoiceHasEpisode = async (invoice: invoicesApi.Invoice) => {
  if (invoice.encounter_id || invoice.appointment_id) return true;
  if (!invoice.treatment_plan_id) return false;
  return !!(await treatmentPlansApi.get(invoice.treatment_plan_id)).encounter_id;
};

export default function AccountingPayerReview() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { confirm, confirmDialog } = useConfirm();
  const canRequestFinancialDecision = can('invoices', 'update') && can('care_episodes', 'financial_request');
  const { digits, step: moneyStep } = useCurrency();
  const [searchParams] = useSearchParams();
  const selectedInvoiceId = searchParams.get('invoice');
  const [items, setItems] = useState<accounting.InsurerAdjudication[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<invoicesApi.Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [decision, setDecision] = useState<Record<string, Exclude<accounting.AdjudicationDecision, 'await_appeal'>>>({});
  const [amount, setAmount] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
  const [reference, setReference] = useState<Record<string, string>>({});
  const [line, setLine] = useState<Record<string, string>>({});
  const [newDecision, setNewDecision] = useState<Exclude<accounting.AdjudicationDecision, 'appeal_upheld'>>('await_appeal');
  const [newAmount, setNewAmount] = useState('');
  const [newReason, setNewReason] = useState('');
  const [newEvidence, setNewEvidence] = useState('');
  const [newLine, setNewLine] = useState('');

  const reload = useCallback(async () => {
    try { setItems(await accounting.listInsurerAdjudications()); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.payer_review.load_error')); }
    finally { setLoading(false); }
  }, [t]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!selectedInvoiceId) { setSelectedInvoice(null); return; }
    let active = true;
    void invoicesApi.get(selectedInvoiceId).then((invoice) => { if (active) setSelectedInvoice(invoice); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : t('accounting.payer_review.load_error')); });
    return () => { active = false; };
  }, [selectedInvoiceId, t]);

  async function resolve(item: accounting.InsurerAdjudication) {
    const outcome = decision[item.id] ?? 'appeal_upheld';
    if (!amount[item.id] || !reason[item.id]?.trim() || !reference[item.id]?.trim()) return;
    if (!(await confirm(t('accounting.payer_review.confirm_resolution')))) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const input = { resolves_adjudication_id: item.id, decision: outcome, amount: amount[item.id], payer_reason: reason[item.id],
        contract_reference: reference[item.id], ...(outcome === 'reprice_service' ? { invoice_item_id: line[item.id] } : {}) };
      const invoice = await invoicesApi.get(item.invoice_id);
      const requiresApproval = canRequestFinancialDecision && await invoiceHasEpisode(invoice);
      if (requiresApproval) {
        await insurerPayments.submitAdjudicationRequest(item.invoice_id, { ...input, reason: reason[item.id], idempotency_key: crypto.randomUUID() });
      } else {
        await accounting.resolveAppeal(item.invoice_id, input, crypto.randomUUID());
      }
      setNotice(t(requiresApproval ? 'insurerApproval.requestSubmitted' : 'accounting.payer_review.resolution_saved'));
      setAmount((current) => ({ ...current, [item.id]: '' })); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.payer_review.save_error')); }
    finally { setSaving(false); }
  }

  async function submitDecision() {
    if (!selectedInvoice || !newAmount || !newReason.trim() || !newEvidence.trim()) return;
    if (!(await confirm(t('accounting.payer_review.confirm_denial')))) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const input = { decision: newDecision, amount: newAmount, payer_reason: newReason.trim(),
        contract_reference: newEvidence.trim(), ...(newDecision === 'reprice_service' ? { invoice_item_id: newLine } : {}) };
      const requiresApproval = canRequestFinancialDecision && await invoiceHasEpisode(selectedInvoice);
      if (requiresApproval) {
        await insurerPayments.submitAdjudicationRequest(selectedInvoice.id, { ...input, reason: newReason.trim(), idempotency_key: crypto.randomUUID() });
      } else {
        await accounting.recordInsurerDecision(selectedInvoice.id, input, crypto.randomUUID());
      }
      setNotice(t(requiresApproval ? 'insurerApproval.requestSubmitted' : 'accounting.payer_review.denial_saved'));
      setNewAmount(''); setNewReason(''); setNewEvidence(''); setNewLine(''); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.payer_review.save_error')); }
    finally { setSaving(false); }
  }

  const pending = items.filter((item) => item.decision === 'await_appeal');
  return <div className="space-y-4">
    <PageHeader title={t('accounting.payer_review.title')} />
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {selectedInvoiceId && <Card className="space-y-3 p-4">
      <h2 className="font-semibold">{t('accounting.payer_review.new_decision')}</h2>
      {!selectedInvoice ? <Skeleton className="h-16" /> : <>
        <p><Link className="text-primary underline" to={`/billing/invoices/${selectedInvoice.id}`}>{selectedInvoice.invoice_number}</Link> · {selectedInvoice.patient.patient_number} · {selectedInvoice.patient.name}</p>
        <p className="text-sm">{t('accounting.payer_review.balances', { patient: selectedInvoice.patient_balance, insurer: selectedInvoice.insurer_balance })}</p>
        {can('invoices', 'update') && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Select name="new-denial-decision" label={t('accounting.payer_review.new_outcome')} value={newDecision}
            onChange={(event) => setNewDecision(event.target.value as typeof newDecision)}
            options={(['await_appeal', 'transfer_to_patient', 'credit_loss', 'reprice_service'] as const).map((value) => ({ value, label: t(`accounting.payer_review.decision_${value}`) }))} />
          <Input name="new-denial-amount" label={t('accounting.payer_review.resolution_amount')} type="number" min={moneyStep} max={selectedInvoice.insurer_balance} step={moneyStep} value={newAmount}
            onChange={(event) => setNewAmount(event.target.value)} required />
          <Input name="new-denial-reason" label={t('accounting.payer_review.reason')} value={newReason} onChange={(event) => setNewReason(event.target.value)} required />
          <Input name="new-denial-evidence" label={t('accounting.payer_review.evidence')} value={newEvidence} onChange={(event) => setNewEvidence(event.target.value)} required />
          {newDecision === 'reprice_service' && <Select name="new-denial-line" label={t('accounting.payer_review.invoice_line_id')} value={newLine}
            onChange={(event) => setNewLine(event.target.value)} options={[{ value: '', label: t('accounting.payer_review.choose_line') }, ...selectedInvoice.items.map((item) => ({ value: item.id, label: item.description }))]} />}
          <Button type="button" disabled={saving || !newAmount || !newReason.trim() || !newEvidence.trim() || (newDecision === 'reprice_service' && !newLine)} onClick={() => void submitDecision()}>
            {saving ? t('common.saving') : t('accounting.payer_review.submit_decision')}
          </Button>
        </div>}
      </>}
    </Card>}
    <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.payer_review.pending')}</h2>
      {loading ? <Skeleton className="h-24" /> : pending.length === 0 ? <p>{t('accounting.payer_review.empty')}</p> : <ul className="space-y-3">
        {pending.map((item) => {
          const resolved = item.resolutions.reduce((sum, resolution) => sum + toMinor(resolution.amount, digits), 0);
          const remaining = fromMinor(Math.max(0, toMinor(item.amount, digits) - resolved), digits);
          return <li key={item.id} className="rounded border p-3">
            <div className="flex flex-wrap justify-between gap-2"><div>
              <p className="font-medium"><Link className="text-primary underline" to={`/billing/invoices/${item.invoice_id}`}>{item.invoice.invoice_number}</Link> · {item.invoice.patient.patient_number} · {item.invoice.patient.first_name} {item.invoice.patient.last_name}</p>
              <p className="text-sm">{item.invoice.insurance_company?.name ?? '—'} · {t('accounting.payer_review.original_denial', { amount: item.amount })} · {t('accounting.payer_review.remaining', { amount: remaining })}</p>
              <p className="text-sm">{item.payer_reason} · {item.contract_reference}</p>
              <p className="text-sm">{t('accounting.payer_review.balances', { patient: item.invoice.patient_balance, insurer: item.invoice.insurer_balance })}</p>
              {item.resolutions.map((resolution) => <p className="text-sm" key={resolution.id}>{t(`accounting.payer_review.decision_${resolution.decision}`)} · {resolution.amount} · {resolution.payer_reason} · {t('accounting.payer_review.posting_status', { status: t(`accounting.advances.posting_${resolution.posting_status}`) })}{resolution.posting_error_code ? ` · ${resolution.posting_error_code}` : ''}</p>)}
            </div><span className="text-sm">{t('accounting.payer_review.history_actor', { name: `${item.actor.first_name} ${item.actor.last_name}` })}</span></div>
            {can('invoices', 'update') && Number(remaining) > 0 && <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Select name={`decision-${item.id}`} label={t('accounting.payer_review.outcome')} value={decision[item.id] ?? 'appeal_upheld'}
                onChange={(event) => setDecision((current) => ({ ...current, [item.id]: event.target.value as Exclude<accounting.AdjudicationDecision, 'await_appeal'> }))}
                options={(['appeal_upheld', 'transfer_to_patient', 'credit_loss', 'reprice_service'] as const).map((value) => ({ value, label: t(`accounting.payer_review.decision_${value}`) }))} />
              <Input name={`amount-${item.id}`} label={t('accounting.payer_review.resolution_amount')} type="number" min={moneyStep} max={remaining} step={moneyStep} value={amount[item.id] ?? ''}
                onChange={(event) => setAmount((current) => ({ ...current, [item.id]: event.target.value }))} />
              <Input name={`reason-${item.id}`} label={t('accounting.payer_review.reason')} value={reason[item.id] ?? ''}
                onChange={(event) => setReason((current) => ({ ...current, [item.id]: event.target.value }))} required />
              <Input name={`reference-${item.id}`} label={t('accounting.payer_review.evidence')} value={reference[item.id] ?? item.contract_reference}
                onChange={(event) => setReference((current) => ({ ...current, [item.id]: event.target.value }))} required />
              {(decision[item.id] ?? 'appeal_upheld') === 'reprice_service' && <Input name={`line-${item.id}`} label={t('accounting.payer_review.invoice_line_id')} value={line[item.id] ?? ''}
                onChange={(event) => setLine((current) => ({ ...current, [item.id]: event.target.value }))} required />}
              <Button type="button" disabled={saving || !amount[item.id] || !reason[item.id]?.trim() || !reference[item.id]?.trim()}
                onClick={() => void resolve(item)}>{saving ? t('common.saving') : t('accounting.payer_review.resolve')}</Button>
            </div>}
          </li>;
        })}
      </ul>}
    </Card>
    <Card className="space-y-2 p-4"><h2 className="font-semibold">{t('accounting.payer_review.history')}</h2>
      {items.filter((item) => item.decision !== 'await_appeal').length === 0 ? <p>{t('accounting.payer_review.history_empty')}</p> : items.filter((item) => item.decision !== 'await_appeal').map((item) =>
        <p key={item.id} className="text-sm"><Link className="text-primary underline" to={`/billing/invoices/${item.invoice_id}`}>{item.invoice.invoice_number}</Link> · {t(`accounting.payer_review.decision_${item.decision}`)} · {item.amount} · {item.payer_reason} · {t('accounting.payer_review.posting_status', { status: t(`accounting.advances.posting_${item.posting_status}`) })}{item.posting_error_code ? ` · ${item.posting_error_code}` : ''}</p>)}
    </Card>
  </div>;
}
