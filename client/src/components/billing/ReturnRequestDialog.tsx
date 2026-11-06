import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as returnsApi from '../../api/returns';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, SegmentedControl } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useReturnLine } from './useReturnLine';

export interface ReturnRequestDialogProps {
  open: boolean;
  /** The billed service to take back. */
  procedure: { id: string; name: string } | null;
  /** The invoice that holds it - read to show the line's amount and whether the line has an insurer share. */
  invoice: { id: string; invoice_number: string | null } | null;
  onClose: () => void;
  onSaved: (request: returnsApi.ReturnRequest) => void;
}

type Mode = returnsApi.ReturnKind;

/**
 * MVP v1.63.8 §12 rule 44: *Request return* for a service on an issued invoice - the reason (3-500 characters) and whether the whole
 * line or a part of it comes back. An approver (Invoices Update) decides; approving issues the credit note and, for the whole line,
 * cancels the service. The insurer's amount is asked only when the line has an insurer share (both are offered when the invoice
 * cannot be read here); the server checks every figure again.
 */
export function ReturnRequestDialog({ open, procedure, invoice, onClose, onSaved }: ReturnRequestDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const [mode, setMode] = useState<Mode>('whole');
  const [reason, setReason] = useState('');
  const [patientAmount, setPatientAmount] = useState('');
  const [insurerAmount, setInsurerAmount] = useState('');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const { total, insurerShown } = useReturnLine(open, invoice?.id, 'procedure', procedure?.id);

  useEffect(() => {
    if (!open) return;
    reset();
    setMode('whole');
    setReason('');
    setPatientAmount('');
    setInsurerAmount('');
    setLocalErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice?.id, procedure?.id]);

  const lineTotal = total === null ? null : units.fixed(total);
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
    if (saving || !procedure) return;
    const problems: Record<string, string> = {};
    const trimmed = reason.trim();
    if (trimmed.length < 3) problems.reason = t('procedureReturns.reason_required');
    if (mode === 'part' && !(Number(patientAmount) > 0) && !(insurerShown && Number(insurerAmount) > 0)) problems.patient_amount = t('procedureReturns.amount_required');
    setLocalErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    reset();
    try {
      const input: returnsApi.ReturnRequestInput =
        mode === 'whole'
          ? { reason: trimmed, kind: 'whole' }
          : {
              reason: trimmed,
              kind: 'part',
              ...(patientAmount ? { patient_amount: patientAmount } : {}),
              ...(insurerShown && insurerAmount ? { insurer_amount: insurerAmount } : {}),
            };
      onSaved(await returnsApi.request(procedure.id, input));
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
      title={t('procedureReturns.request_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="return-request-form" isLoading={saving} disabled={!procedure}>{t('procedureReturns.send_request')}</Button>
        </>
      }
    >
      <form id="return-request-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {procedure && (
          <p className="text-md text-text">
            {t('procedureReturns.request_intro', { service: procedure.name, number: invoice?.invoice_number ?? '' })}
          </p>
        )}
        <SegmentedControl
          name="return-kind"
          label={t('procedureReturns.what_to_return')}
          value={mode}
          onChange={(v) => v && setMode(v)}
          options={[
            { value: 'whole' as const, label: t('procedureReturns.kind.whole') },
            { value: 'part' as const, label: t('procedureReturns.kind.part') },
          ]}
        />
        {lineTotal && <p className="text-sm text-text-secondary">{t('procedureReturns.line_amount', { amount: formatMoney(lineTotal, units.currency, i18n.language) })}</p>}
        {mode === 'whole' && <p className="text-sm text-text-secondary">{t('procedureReturns.whole_hint')}</p>}
        {mode === 'part' && (
          <>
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
            {insurerShown && (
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
          name="reason"
          label={t('procedureReturns.reason')}
          required
          maxLength={500}
          value={reason}
          error={errorOf('reason')}
          onValueChange={(text) => {
            setReason(text);
            clear('reason');
          }}
        />
      </form>
    </Modal>
  );
}

export default ReturnRequestDialog;
