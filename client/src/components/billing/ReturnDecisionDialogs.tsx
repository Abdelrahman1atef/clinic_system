import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as returnsApi from '../../api/returns';
import type { CreditDisposition } from '../../api/billing';
import { outstandingFor, type InvoiceSummary } from '../../api/invoices';
import { refundableOf } from '../../api/payments';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useCurrency } from '../../hooks/useCurrency';
import { usePermissions } from '../../hooks/usePermissions';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { Alert, Button, Input, Modal, SegmentedControl, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useReturnLine } from './useReturnLine';
import type { Translate } from './status';

/** What a request asks for, in words: the whole line, or the stated amounts of a part. */
export const askedText = (request: returnsApi.ReturnRequest, currency: string, language: string, t: Translate): string => {
  if (request.kind === 'whole') return t('procedureReturns.kind.whole');
  const parts = [
    request.patient_amount !== null && Number(request.patient_amount) > 0 ? t('procedureReturns.asked_patient', { amount: formatMoney(request.patient_amount, currency, language) }) : null,
    request.insurer_amount !== null && Number(request.insurer_amount) > 0 ? t('procedureReturns.asked_insurer', { amount: formatMoney(request.insurer_amount, currency, language) }) : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' + ') : t('procedureReturns.kind.part');
};

export interface ApproveReturnDialogProps {
  open: boolean;
  request: returnsApi.ReturnRequest | null;
  onClose: () => void;
  onApproved: (result: returnsApi.ApprovedReturn) => void;
}

type Mode = 'as_asked' | 'less';

/**
 * MVP v1.63.8 §12 rule 44: *Approve* a return - as asked (one click and *Approve*), or *Approve less* with stated amounts (a part of a
 * whole-line request, or less of a part request), and an optional note. Approving issues the credit note and, for the whole line, cancels
 * the service. Invoices Update.
 */
export function ApproveReturnDialog({ open, request, onClose, onApproved }: ApproveReturnDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const { can } = usePermissions();
  const mayRefund = can('payments', 'refund');
  const mayApply = can('payments', 'create');
  const immutableDecision = Boolean(request?.care_financial_request);
  const [mode, setMode] = useState<Mode>('as_asked');
  const [patientAmount, setPatientAmount] = useState('');
  const [insurerAmount, setInsurerAmount] = useState('');
  const [note, setNote] = useState('');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [refunds, setRefunds] = useState<Record<string, string>>({});
  const [targets, setTargets] = useState<InvoiceSummary[]>([]);
  const intent = useRef<{ request: string; key: string } | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const { invoice, line, insurerShown, loading } = useReturnLine(open && !immutableDecision && (mayApply || mayRefund || (mode === 'less' && request?.kind === 'whole')),
    request?.invoice.id, 'item', request?.line.id);

  const minor = (value: string | undefined | null) => toMinor(value || '0', units.digits);
  const monetary = (value: number) => formatMoney(fromMinor(value, units.digits), units.currency, i18n.language);
  const remaining = invoice ? Math.max(0, minor(invoice.patient_total) - minor(invoice.credit_patient)) : 0;
  const whole = request?.kind === 'whole' && mode === 'as_asked';
  const base = invoice?.items.reduce((sum, item) => sum + minor(item.patient_share), 0) ?? 0;
  const tax = minor(invoice?.tax_amount) - (invoice?.items.reduce((sum, item) => sum + minor(item.insurer_tax), 0) ?? 0);
  const scale = (value: number) => base > 0 ? Math.round(value * (minor(invoice?.patient_total) - tax) / base) : 0;
  const lineCredit = invoice?.credit_notes?.filter((note) => note.invoice_item_id === line?.id ||
    (line?.procedure_id && note.procedure_id === line.procedure_id)).reduce((sum, note) => sum + minor(note.patient_amount), 0) ?? 0;
  const adjustment = whole && line
    ? Math.min(remaining, Math.max(0, scale(minor(line.patient_share)) + scale(minor(line.patient_tax)) - lineCredit))
    : minor(mode === 'less' ? patientAmount : request?.patient_amount);
  const before = minor(invoice?.patient_balance);
  const available = Math.max(0, adjustment - before);
  const payments = (invoice?.payments ?? []).filter((payment) => payment.kind === 'payment' && minor(refundableOf(payment, units.digits)) > 0);
  let toRefund = available;
  const defaults = Object.fromEntries(payments.map((payment) => {
    const amount = Math.min(toRefund, minor(refundableOf(payment, units.digits)));
    toRefund -= amount;
    return [payment.id, fromMinor(amount, units.digits)];
  }));
  const disposition = immutableDecision ? 'retain' : choice ?? (mayRefund && whole && available > 0 && payments.length ? 'refund' : 'retain');
  const waitingForRefund = mayRefund && whole && loading;
  const patientId = request?.invoice.patient.id;
  const sourceId = invoice?.id;

  useEffect(() => {
    if (!open || disposition !== 'apply' || !patientId) return;
    let current = true;
    void outstandingFor(patientId, true).then(({ items }) => {
      if (current) setTargets(items.filter((item) => item.id !== sourceId));
    }, (failure: unknown) => { if (current) setFromError(failure); });
    return () => { current = false; };
  }, [open, disposition, patientId, sourceId, setFromError]);

  useEffect(() => {
    if (!open) return;
    reset();
    setMode('as_asked');
    setPatientAmount('');
    setInsurerAmount('');
    setNote('');
    setChoice(null);
    setTarget('');
    setApplyAmount('');
    setRefunds({});
    intent.current = null;
    setLocalErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request?.id]);

  // A part request is cut down on the shares it named; a whole-line request on either share of the line.
  const showPatient = request?.kind === 'whole' || (request?.patient_amount !== null && request?.patient_amount !== undefined);
  const showInsurer = request?.kind === 'whole' ? insurerShown : request?.insurer_amount !== null && request?.insurer_amount !== undefined;
  const errorOf = (field: string) => fieldErrors[field] ?? localErrors[field];
  const clear = (field: string) => {
    clearField(field);
    setLocalErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || waitingForRefund || !request) return;
    if (mode === 'less' && !(Number(patientAmount) > 0) && !(showInsurer && Number(insurerAmount) > 0)) {
      setLocalErrors({ patient_amount: t('procedureReturns.amount_required') });
      return;
    }
    let movement: CreditDisposition | null = null;
    if (disposition === 'refund') {
      const allocations = payments.flatMap((payment) => {
        const amount = refunds[payment.id] ?? defaults[payment.id];
        return minor(amount) > 0 ? [{ payment_id: payment.id, amount }] : [];
      });
      if (!allocations.length) {
        setLocalErrors({ disposition: t('procedureReturns.amount_required') });
        return;
      }
      movement = { kind: 'refund', allocations };
    }
    if (disposition === 'apply') {
      if (!target || !(minor(applyAmount) > 0)) {
        setLocalErrors({ disposition: t('settlement.select_target') });
        return;
      }
      movement = { kind: 'apply', invoice_id: target, amount: applyAmount };
    }
    setSaving(true);
    reset();
    try {
      const body: returnsApi.ApproveInput = {
        ...(mode === 'less' && patientAmount ? { patient_amount: patientAmount } : {}),
        ...(mode === 'less' && showInsurer && insurerAmount ? { insurer_amount: insurerAmount } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(movement ? { disposition: movement } : {}),
      };
      if (movement) {
        const fingerprint = JSON.stringify(body);
        if (intent.current?.request !== fingerprint) intent.current = { request: fingerprint, key: crypto.randomUUID() };
        onApproved(await returnsApi.approve(request.id, body, intent.current.key));
      } else {
        onApproved(await returnsApi.approve(request.id, body));
      }
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('procedureReturns.approve_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="approve-return-form" isLoading={saving || waitingForRefund} disabled={!request}>
            {t(disposition === 'refund' ? 'settlement.approve_refund' : 'procedureReturns.approve')}
          </Button>
        </>
      }
    >
      <form id="approve-return-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {request && (
          <>
            <p className="text-md text-text">
              {t('procedureReturns.approve_intro', { service: request.procedure.name, number: request.invoice.invoice_number ?? '' })}
            </p>
            <p className="text-sm text-text-secondary">{t('procedureReturns.asked_line', { asked: askedText(request, units.currency, i18n.language, t) })}</p>
            {request.care_financial_request && <>
              <p className="text-sm text-text-secondary">{t('settlement.disposition')}: {t('settlement.retain')}</p>
              <p className="text-xs text-text-secondary">{t('procedureReturns.expires_at')}: {new Date(request.care_financial_request.expires_at).toLocaleDateString(dateLocale(i18n.language))}</p>
            </>}
          </>
        )}
        {!immutableDecision && <SegmentedControl
          name="approve-mode"
          label={t('procedureReturns.approve_amount')}
          value={mode}
          onChange={(v) => v && setMode(v)}
          options={[
            { value: 'as_asked' as const, label: t('procedureReturns.as_asked') },
            { value: 'less' as const, label: t('procedureReturns.approve_less') },
          ]}
        />}
        {!immutableDecision && mode === 'less' && (
          <>
            {showPatient && (
              <Input
                name="patient_amount"
                label={t('procedureReturns.patient_amount')}
                type="number"
                min="0"
                step={units.step}
                inputMode="decimal"
                dir="ltr"
                value={patientAmount}
                error={errorOf('patient_amount')}
                onChange={(e) => {
                  setPatientAmount(e.target.value);
                  clear('patient_amount');
                }}
              />
            )}
            {showInsurer && (
              <Input
                name="insurer_amount"
                label={t('procedureReturns.insurer_amount')}
                type="number"
                min="0"
                step={units.step}
                inputMode="decimal"
                dir="ltr"
                value={insurerAmount}
                error={errorOf('insurer_amount')}
                onChange={(e) => {
                  setInsurerAmount(e.target.value);
                  clear('insurer_amount');
                }}
              />
            )}
          </>
        )}
        {!immutableDecision && invoice && available > 0 && (mayApply || (mayRefund && payments.length > 0)) && (
          <>
            <p>{t('settlement.debt_reduction', { amount: monetary(Math.max(0, Math.min(adjustment, before))) })}</p>
            <p>{t('settlement.available', { amount: monetary(available) })}</p>
            <Select name="return_disposition" label={t('settlement.disposition')} error={errorOf('disposition')} value={disposition}
              onChange={(event) => { setChoice(event.target.value); clear('disposition'); }}
              options={[{ value: 'retain', label: t('settlement.retain') },
                ...(mayRefund && payments.length ? [{ value: 'refund', label: t('refund.action') }] : []),
                ...(mayApply ? [{ value: 'apply', label: t('settlement.apply') }] : [])]} />
            {disposition === 'refund' && payments.map((payment) => (
              <Input key={payment.id} name={`return_refund_${payment.id}`} type="number" min="0" dir="ltr" step={units.step}
                label={t('settlement.refund_payment', { number: payment.payment_number })}
                value={refunds[payment.id] ?? defaults[payment.id]} max={refundableOf(payment, units.digits)}
                onChange={(event) => setRefunds((values) => ({ ...values, [payment.id]: event.target.value }))} />
            ))}
            {disposition === 'apply' && <>
              <Select name="return_target" value={target} label={t('settlement.target')} placeholder={t('settlement.select_target')}
                options={targets.map((item) => ({ value: item.id, label: item.invoice_number ?? '' }))}
                onChange={(event) => {
                  const id = event.target.value;
                  setTarget(id);
                  const found = targets.find((item) => item.id === id);
                  setApplyAmount(fromMinor(Math.min(available, minor(found?.patient_balance)), units.digits));
                }} />
              <Input name="return_apply_amount" type="number" min={units.step} max={fromMinor(available, units.digits)}
                dir="ltr" step={units.step} label={t('invoice.amount')} value={applyAmount} onChange={(event) => setApplyAmount(event.target.value)} />
            </>}
          </>
        )}
        <SuggestedTextarea
          suggestions="billing_notes"
          name="note"
          label={t('procedureReturns.note')}
          maxLength={500}
          value={note}
          error={errorOf('note')}
          onValueChange={setNote}
        />
      </form>
    </Modal>
  );
}

export interface DeclineReturnDialogProps {
  open: boolean;
  request: returnsApi.ReturnRequest | null;
  onClose: () => void;
  onDeclined: (request: returnsApi.ReturnRequest) => void;
}

/** MVP v1.63.8 §12 rule 44: *Decline* a return with a required reason (3-500 characters) the requester reads. Invoices Update. */
export function DeclineReturnDialog({ open, request, onClose, onDeclined }: DeclineReturnDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setReason('');
    setLocalError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !request) return;
    if (reason.trim().length < 3) {
      setLocalError(t('procedureReturns.reason_required'));
      return;
    }
    setSaving(true);
    reset();
    try {
      onDeclined(await returnsApi.decline(request.id, reason.trim()));
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('procedureReturns.decline_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="decline-return-form" variant="danger" isLoading={saving} disabled={!request}>{t('procedureReturns.decline')}</Button>
        </>
      }
    >
      <form id="decline-return-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {request && <p className="text-md text-text">{t('procedureReturns.decline_intro', { service: request.procedure.name, number: request.invoice.invoice_number ?? '' })}</p>}
        <SuggestedTextarea
          suggestions="billing_notes"
          name="reason"
          label={t('procedureReturns.decline_reason')}
          required
          maxLength={500}
          value={reason}
          error={fieldErrors.reason ?? localError ?? undefined}
          onValueChange={(text) => {
            setReason(text);
            setLocalError(null);
            clearField('reason');
          }}
        />
      </form>
    </Modal>
  );
}
