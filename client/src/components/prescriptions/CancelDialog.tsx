import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../api/client';
import { prescriptionsApi, type Prescription } from '../../api/prescriptions';
import { Alert, Button, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface CancelDialogProps {
  /** The issued prescription to cancel or correct; `null` = closed. */
  prescription: Prescription | null;
  /** `correct` = cancel and open a draft copy in one step (RX8, only inside the visit's window). */
  mode: 'cancel' | 'correct';
  onClose: () => void;
  onCancelled: (result: { cancelled: Prescription; draft?: Prescription }) => void;
}

const MIN = 3;
const MAX = 300;

/** 053 (MVP v1.51 §28 RX8): *Cancel* (a reason of 3–300 characters, the number is never reused) and *Correct*. */
export function CancelDialog({ prescription, mode, onClose, onCancelled }: CancelDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReason('');
    setError(null);
  }, [prescription?.id, mode]);

  if (!prescription) return null;

  const submit = async () => {
    const text = reason.trim();
    if (text.length < MIN || text.length > MAX) {
      setError(t('prescriptions.cancel.reason_length', { min: MIN, max: MAX }));
      return;
    }
    setBusy(true);
    try {
      if (mode === 'correct') onCancelled(await prescriptionsApi.correct(prescription.id, text));
      else onCancelled({ cancelled: await prescriptionsApi.cancel(prescription.id, text) });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'correct' ? t('prescriptions.cancel.correct_title', { number: prescription.number }) : t('prescriptions.cancel.title', { number: prescription.number });
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant={mode === 'correct' ? 'primary' : 'danger'} isLoading={busy} onClick={() => void submit()}>
            {mode === 'correct' ? t('prescriptions.cancel.correct_confirm') : t('prescriptions.cancel.confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-ds-3">
        <p className="text-sm text-text">{mode === 'correct' ? t('prescriptions.cancel.correct_hint') : t('prescriptions.cancel.hint')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <SuggestedTextarea suggestions="cancellation_reason" name="prescription-cancel-reason" required label={t('prescriptions.cancel.reason')} value={reason} maxLength={MAX} rows={2} onValueChange={setReason} />
      </div>
    </Modal>
  );
}

export default CancelDialog;
