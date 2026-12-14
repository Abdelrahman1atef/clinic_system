import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as billing from '../../api/billing';
import { outstandingFor, type Invoice, type InvoiceSummary } from '../../api/invoices';
import { refundableOf } from '../../api/payments';
import { useCurrency } from '../../hooks/useCurrency';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, Select, Textarea } from '../ui';

interface Props {
  invoice: Invoice;
  mode: 'discount' | 'credit';
  canRefund: boolean;
  canApply: boolean;
  initial?: { amount: string; reason: string };
  onClose: () => void;
  onSaved: (pending: 'discount' | 'patient_credit' | null) => void;
}

export function SettlementDialog({ invoice, mode, canRefund, canApply, initial, onClose, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const { banner, fieldErrors, setFromError, reset } = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [type, setType] = useState('amount');
  const [value, setValue] = useState(initial?.amount ?? '');
  const [reason, setReason] = useState(initial?.reason ?? '');
  const [choice, setChoice] = useState('retain');
  const [target, setTarget] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [refunds, setRefunds] = useState<Record<string, string>>({});
  const [targets, setTargets] = useState<InvoiceSummary[]>([]);
  const [targetError, setTargetError] = useState(false);
  const intent = useRef<{ fingerprint: string; key: string } | null>(null);
  const payments = invoice.payments.filter((payment) => payment.kind === 'payment' && Number(refundableOf(payment, units.digits)) > 0);
  const bill = (minor: number) => formatMoney(fromMinor(minor, units.digits), invoice.currency, i18n.language);
  const minor = (val: string) => toMinor(val || '0', units.digits);
  const previous = minor(invoice.patient_balance);
  const basis = invoice.items.reduce((sum, item) => sum + minor(item.patient_share), 0);
  // A percentage is of the patient share before tax (rule 49 (b)); the credit note carries that share's tax as well.
  const patientTax = minor(invoice.tax_amount) - invoice.items.reduce((sum, item) => sum + minor(item.insurer_tax), 0);
  const shareBeforeTax = minor(invoice.patient_total) - patientTax;
  const withTax = (net: number) => net + (shareBeforeTax > 0 ? Math.round(net * patientTax / shareBeforeTax) : 0);
  const adjustment = mode === 'credit' ? 0 : type === 'amount' ? minor(value) : withTax(Math.round(basis * (Number(value) || 0) / 100));
  const available = Math.max(0, adjustment - previous);
  const debtReduction = Math.max(0, Math.min(previous, adjustment));

  useEffect(() => {
    if (choice !== 'apply') return;
    let current = true;
    setTargetError(false);
    void outstandingFor(invoice.patient.id, true).then(({ items }) => {
      if (current) setTargets(items.filter((item) => item.id !== invoice.id));
    }, () => { if (current) setTargetError(true); });
    return () => { current = false; };
  }, [choice, invoice.id, invoice.patient.id]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const source: billing.SettlementSource = mode === 'credit' ? { kind: 'existing_credit', ...(choice === 'refund' ? { reason: reason.trim() } : {}) } : {
      kind: 'post_payment_discount', reason: reason.trim(), ...(type === 'amount' ? { amount: value } : { percentage: value }),
    };
    const disposition: billing.CreditDisposition = choice === 'apply'
      ? { kind: 'apply', invoice_id: target, amount: applyAmount }
      : choice === 'refund'
        ? { kind: 'refund', allocations: payments.filter((payment) => minor(refunds[payment.id] ?? '') > 0)
          .map((payment) => ({ payment_id: payment.id, amount: refunds[payment.id] })) }
        : { kind: 'retain' };
    const fingerprint = JSON.stringify({ source, disposition });
    if (intent.current?.fingerprint !== fingerprint) intent.current = { fingerprint, key: crypto.randomUUID() };
    setSaving(true);
    reset();
    try {
      const saved = await billing.settleInvoice(invoice.id, intent.current.key, source, disposition);
      onSaved(saved.discount_request?.status === 'requested' ? 'discount' : saved.care_financial_request ? 'patient_credit' : null);
    } catch (error) {
      setFromError(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t(mode === 'discount' ? 'settlement.discount' : 'settlement.use_credit')} footer={
      <>
        <Button variant="secondary" onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
        <Button type="submit" form="invoice-settlement" isLoading={saving}>{t('settlement.confirm')}</Button>
      </>
    }>
      <form id="invoice-settlement" onSubmit={submit} className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {mode === 'discount' && (
          <>
            <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
              <Select name="discount_type" label={t('settlement.discount_type')} value={type} onChange={(event) => setType(event.target.value)}
                options={[{ value: 'amount', label: t('invoice.amount') }, { value: 'percentage', label: t('settlement.percentage') }]} />
              <Input name="discount_value" label={t('settlement.discount_value')} value={value} required type="number"
                min={type === 'amount' ? units.step : '0.001'} max={type === 'percentage' ? 100 : undefined}
                step={type === 'amount' ? units.step : '0.001'} dir="ltr"
                error={fieldErrors[type === 'amount' ? 'source.amount' : 'source.percentage']}
                onChange={(event) => setValue(event.target.value)} />
            </div>
            <Textarea name="discount_reason" label={t('invoice.reason')} value={reason} required minLength={3} maxLength={500}
              dir="auto" error={fieldErrors['source.reason']} onChange={(event) => setReason(event.target.value)} />
            <p>{t('settlement.debt_reduction', { amount: bill(debtReduction) })}</p>
          </>
        )}
        <p>{t('settlement.available', { amount: bill(available) })}</p>
        <Select name="credit_disposition" label={t('settlement.disposition')} value={choice}
          onChange={(event) => setChoice(event.target.value)}
          options={[
            { value: 'retain', label: t('settlement.retain') },
            ...(canRefund && payments.length ? [{ value: 'refund', label: t('refund.action') }] : []),
            ...(canApply ? [{ value: 'apply', label: t('settlement.apply') }] : []),
          ]} />
        {mode === 'credit' && choice === 'refund' && (
          <Textarea name="credit_refund_reason" label={t('invoice.reason')} value={reason} required minLength={3} maxLength={500}
            dir="auto" error={fieldErrors['source.reason']} onChange={(event) => setReason(event.target.value)} />
        )}
        {choice === 'refund' && payments.map((payment) => (
          <Input key={payment.id} name={`refund_${payment.id}`} type="number" min="0" step={units.step}
            max={refundableOf(payment, units.digits)} dir="ltr"
            label={t('settlement.refund_payment', { number: payment.payment_number })}
            value={refunds[payment.id] ?? ''} onChange={(event) => {
              const amount = event.target.value;
              setRefunds((previousRefunds) => ({ ...previousRefunds, [payment.id]: amount }));
            }} />
        ))}
        {choice === 'apply' && (
          <>
            {targetError && <Alert variant="error">{t('errors.unexpected')}</Alert>}
            <Select name="target_invoice" label={t('settlement.target')} placeholder={t('settlement.select_target')}
              required value={target} options={targets.map((item) => ({
                value: item.id, label: `${item.invoice_number ?? ''} · ${bill(minor(item.patient_balance))}`,
              }))} onChange={(event) => {
                const id = event.target.value;
                const selected = targets.find((item) => item.id === id);
                setTarget(id);
                if (selected) setApplyAmount(fromMinor(Math.min(available, minor(selected.patient_balance)), units.digits));
              }} />
            <Input name="apply_amount" label={t('invoice.amount')} required value={applyAmount} type="number"
              min={units.step} max={fromMinor(available, units.digits)} step={units.step} dir="ltr"
              error={fieldErrors['disposition.amount']} onChange={(event) => setApplyAmount(event.target.value)} />
          </>
        )}
      </form>
    </Modal>
  );
}
