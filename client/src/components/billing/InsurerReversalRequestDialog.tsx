import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as insurerApi from '../../api/insurer-payments';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export function InsurerReversalRequestDialog({ open, payment, currency, onClose, onSaved }: {
  open: boolean;
  payment: insurerApi.InsurerPayment | null;
  currency: string;
  onClose: () => void;
  onSaved: (request: insurerApi.InsurerApprovalRequest) => void;
}) {
  const { t, i18n } = useTranslation();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const key = useRef('');
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    setReason('');
    key.current = globalThis.crypto.randomUUID();
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment?.id]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!payment || saving) return;
    setSaving(true);
    reset();
    try {
      onSaved(await insurerApi.submitReversalRequest(payment.id, { reason: reason.trim(), idempotency_key: key.current }));
    } catch (failure) {
      setFromError(failure);
    } finally {
      setSaving(false);
    }
  };

  return <Modal open={open} title={t('insurerApproval.reverseTitle')} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button type="submit" form="insurer-reversal-request-form" isLoading={saving} disabled={!payment}>{t('insurerApproval.submitReversal')}</Button>
    </>}>
    <form id="insurer-reversal-request-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
      {banner && <Alert variant="error">{banner}</Alert>}
      {payment && <p className="text-sm text-text-secondary">{t('receivables.reverse_of', {
        number: payment.payment_number, amount: formatMoney(payment.amount, currency, i18n.language),
      })}</p>}
      <SuggestedTextarea suggestions="billing_notes" name="reason" label={t('invoice.reason')} required minLength={3} maxLength={300}
        value={reason} error={fieldErrors.reason} onValueChange={(value) => { setReason(value); clearField('reason'); }} />
    </form>
  </Modal>;
}
