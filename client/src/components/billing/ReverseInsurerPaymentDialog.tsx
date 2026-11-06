import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as insurerApi from '../../api/insurer-payments';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface ReverseInsurerPaymentDialogProps {
  open: boolean;
  payment: { id: string; payment_number: string; amount: string } | null;
  currency: string;
  onClose: () => void;
  onSaved: (payment: insurerApi.InsurerPayment) => void;
}

/**
 * Audit C5-17 (decision D15): reverse an insurer payment. It is never deleted: a reason (3-300 characters) is kept, the allocations go
 * back to their invoices (the insurer balance rises again) and the reversal is audited. A payment is reversed once.
 */
export function ReverseInsurerPaymentDialog({ open, payment, currency, onClose, onSaved }: ReverseInsurerPaymentDialogProps) {
  const { t, i18n } = useTranslation();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !payment) return;
    setSaving(true);
    reset();
    try {
      onSaved(await insurerApi.reverse(payment.id, reason.trim()));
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
      title={t('receivables.reverse_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="reverse-insurer-form" variant="danger" isLoading={saving} disabled={!payment}>{t('receivables.reverse_save')}</Button>
        </>
      }
    >
      <form id="reverse-insurer-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {payment && <p className="text-sm text-text-secondary">{t('receivables.reverse_of', { number: payment.payment_number, amount: formatMoney(payment.amount, currency, i18n.language) })}</p>}
        <SuggestedTextarea
          suggestions="billing_notes"
          name="reason"
          label={t('invoice.reason')}
          required
          maxLength={300}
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

export default ReverseInsurerPaymentDialog;
