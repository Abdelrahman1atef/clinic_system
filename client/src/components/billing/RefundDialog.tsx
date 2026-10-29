import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as paymentsApi from '../../api/payments';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useCurrency } from '../../hooks/useCurrency';

export interface RefundDialogProps {
  open: boolean;
  /** The payment being refunded and what can still be refunded of it (the server checks it again). */
  payment: { id: string; payment_number: string; refundable: string } | null;
  currency: string;
  onClose: () => void;
  onSaved: (refund: paymentsApi.RecordedPayment) => void;
}

/**
 * 022 US7 (contracts/ui.md *RefundDialog*; MVP v1.17 §12 rule 19): refund a payment. The amount is pre-filled with what
 * can still be refunded of it, so a full refund needs only a reason and *Refund*.
 */
export function RefundDialog({ open, payment, currency, onClose, onSaved }: RefundDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setAmount(payment?.refundable ?? '');
    setReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !payment) return;
    setSaving(true);
    reset();
    try {
      onSaved(await paymentsApi.refund(payment.id, { amount, reason: reason.trim() }));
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
      title={t('refund.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="refund-form" isLoading={saving} disabled={!payment}>{t('refund.save')}</Button>
        </>
      }
    >
      <form id="refund-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {payment && (
          <p className="text-sm text-text-secondary">
            {t('refund.of_payment', { number: payment.payment_number, refundable: formatMoney(payment.refundable, currency, i18n.language) })}
          </p>
        )}
        <Input
          name="amount"
          label={t('invoice.amount')}
          type="number"
          min="0"
          step={units.step}
          inputMode="decimal"
          dir="ltr"
          required
          value={amount}
          error={fieldErrors.amount}
          onChange={(e) => {
            setAmount(e.target.value);
            clearField('amount');
          }}
        />
        <SuggestedTextarea
          suggestions="billing_notes"
          name="reason"
          label={t('invoice.reason')}
          required
          maxLength={500}
          value={reason}
          error={fieldErrors.reason}
          onValueChange={(text) => {
            setReason(text);
            clearField('reason');
          }}
        />
      </form>
    </Modal>
  );
}

export default RefundDialog;
