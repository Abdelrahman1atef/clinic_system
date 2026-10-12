import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, Textarea } from '@clinic/ui';
import { isApiError } from '../api/client';

export interface ReasonDialogProps {
  open: boolean;
  title: string;
  /** What will happen, in one or two sentences. */
  explain: string;
  confirmLabel: string;
  /** `danger` styles the confirm button as a destructive action (cancel, deactivate). */
  danger?: boolean;
  onClose: () => void;
  /** Performs the action with the reason; a rejected promise keeps the dialog open and shows the error. */
  onConfirm: (reason: string) => Promise<void>;
}

const MAX = 500;

/**
 * The reason every lifecycle and support action needs (MVP v1.22 §25 P10, P28): one required text, 1–500 characters,
 * recorded in the clinic's status history and the platform audit log. The step-up code, when the API asks for one, opens
 * over this dialog (api/client) and the action then continues.
 */
export default function ReasonDialog({ open, title, explain, confirmLabel, danger = false, onClose, onConfirm }: ReasonDialogProps) {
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
    if (!reason.trim()) {
      setError(t('reason.required'));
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
          <Button type="submit" form="reason-form" variant={danger ? 'danger' : 'primary'} isLoading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id="reason-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{explain}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Textarea
          name="reason"
          required
          rows={3}
          maxLength={MAX}
          label={t('reason.label')}
          hint={t('reason.hint', { max: MAX })}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </form>
    </Modal>
  );
}
