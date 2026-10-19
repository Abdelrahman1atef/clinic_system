import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, Textarea } from '@clinic/ui';
import { isApiError } from '../../api/client';

export interface BillingDialogProps {
  open: boolean;
  title: string;
  explain: string;
  confirmLabel: string;
  danger?: boolean;
  /** Extra fields above the reason (plan, reference, amount…). */
  children?: ReactNode;
  /** False keeps the confirm button disabled (an extra field is still missing). */
  valid?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

const MIN = 3;
const MAX = 300;

/**
 * 032 (MVP v1.27 §25 rule B19): every finance action needs a reason (3–300 characters) — recorded in the platform audit
 * log; a refund's fresh code is asked for by the client library when the API wants one. Optional fields come first.
 */
export default function BillingDialog({ open, title, explain, confirmLabel, danger = false, children, valid = true, onClose, onConfirm }: BillingDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setReason('');
    setError(null);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim().length < MIN) {
      setError(t('billing.reason_short', { min: MIN }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      setReason('');
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="billing-form" variant={danger ? 'danger' : 'primary'} isLoading={busy} disabled={!valid}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id="billing-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{explain}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {children}
        <Textarea
          name="reason"
          required
          rows={3}
          maxLength={MAX}
          label={t('reason.label')}
          hint={t('billing.reason_hint', { min: MIN, max: MAX })}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </form>
    </Modal>
  );
}
