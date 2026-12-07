import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as paymentsApi from '../../api/payments';
import { isApiError } from '../../api/client';
import { Link } from 'react-router-dom';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Checkbox, Input, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useCurrency } from '../../hooks/useCurrency';

export interface RefundDialogProps {
  open: boolean;
  /** The payment being refunded and what can still be refunded of it (the server checks it again). */
  payment: { id: string; payment_number: string; refundable: string } | null;
  currency: string;
  onClose: () => void;
  onSaved: (refund: paymentsApi.RefundSubmission) => void;
  onSettlement?: (initial: { amount: string; reason: string }) => void;
  invoicePath?: string;
}

/**
 * 022 US7 (contracts/ui.md *RefundDialog*; MVP v1.17 §12 rule 19): refund a payment. The amount is pre-filled with what
 * can still be refunded of it, so a full refund needs only a reason and *Refund*.
 */
export function RefundDialog({ open, payment, currency, onClose, onSaved, onSettlement, invoicePath }: RefundDialogProps) {
  const { t, i18n } = useTranslation();
  const hintId = useId();
  const units = useCurrency();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [paymentError, setPaymentError] = useState(false);
  const [creditRequired, setCreditRequired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => globalThis.crypto.randomUUID());
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setAmount(payment?.refundable ?? '');
    setReason('');
    setPaymentError(false);
    setCreditRequired(false);
    setIdempotencyKey(globalThis.crypto.randomUUID());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !payment) return;
    setSaving(true);
    setCreditRequired(false);
    reset();
    try {
      onSaved(await paymentsApi.refund(payment.id, {
        amount, reason: reason.trim(), ...(paymentError ? { refund_kind: 'payment_error' } : {}),
        idempotency_key: idempotencyKey,
      }));
    } catch (err) {
      setFromError(err);
      const detail = isApiError(err) ? err.details : null;
      setCreditRequired(Boolean(detail && typeof detail === 'object' && 'code' in detail && detail.code === 'billing.refund_creates_debt'));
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
        {creditRequired && onSettlement && (
          <Button variant="secondary" onClick={() => onSettlement({ amount, reason })}>{t('settlement.discount')}</Button>
        )}
        {creditRequired && invoicePath && (
          <Link className="text-primary underline" to={invoicePath}>{t('settlement.open_invoice')}</Link>
        )}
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
        <div>
          <Checkbox
            name="payment_error"
            label={t('refund.payment_error')}
            aria-describedby={hintId}
            checked={paymentError}
            onChange={(event) => setPaymentError(event.target.checked)}
          />
          <p id={hintId} className="ms-ds-7 text-sm text-text-secondary">{t('refund.payment_error_hint')}</p>
        </div>
      </form>
    </Modal>
  );
}

export default RefundDialog;
