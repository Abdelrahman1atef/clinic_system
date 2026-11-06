import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as returnsApi from '../../api/returns';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, SegmentedControl } from '../ui';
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
  const [mode, setMode] = useState<Mode>('as_asked');
  const [patientAmount, setPatientAmount] = useState('');
  const [insurerAmount, setInsurerAmount] = useState('');
  const [note, setNote] = useState('');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const { insurerShown } = useReturnLine(open && mode === 'less' && request?.kind === 'whole', request?.invoice.id, 'item', request?.line.id);

  useEffect(() => {
    if (!open) return;
    reset();
    setMode('as_asked');
    setPatientAmount('');
    setInsurerAmount('');
    setNote('');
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
    if (saving || !request) return;
    if (mode === 'less' && !(Number(patientAmount) > 0) && !(showInsurer && Number(insurerAmount) > 0)) {
      setLocalErrors({ patient_amount: t('procedureReturns.amount_required') });
      return;
    }
    setSaving(true);
    reset();
    try {
      const body: returnsApi.ApproveInput = {
        ...(mode === 'less' && patientAmount ? { patient_amount: patientAmount } : {}),
        ...(mode === 'less' && showInsurer && insurerAmount ? { insurer_amount: insurerAmount } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      onApproved(await returnsApi.approve(request.id, body));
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
          <Button type="submit" form="approve-return-form" isLoading={saving} disabled={!request}>{t('procedureReturns.approve')}</Button>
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
          </>
        )}
        <SegmentedControl
          name="approve-mode"
          label={t('procedureReturns.approve_amount')}
          value={mode}
          onChange={(v) => v && setMode(v)}
          options={[
            { value: 'as_asked' as const, label: t('procedureReturns.as_asked') },
            { value: 'less' as const, label: t('procedureReturns.approve_less') },
          ]}
        />
        {mode === 'less' && (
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
