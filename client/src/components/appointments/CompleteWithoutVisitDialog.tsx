import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type * as appointmentsApi from '../../api/appointments';
import { isApiError } from '../../api/client';
import { Alert, Button, Modal, Textarea } from '../ui';

/** Audit CLN-13 (D9): the reason is required, 3-300 characters (the server checks it again). */
const REASON_MIN = 3;
const REASON_MAX = 300;

export interface CompleteWithoutVisitDialogProps {
  /** Sends the reason (`appointmentsApi.complete(id, reason)`) - given by the caller. */
  complete: (reason: string) => Promise<appointmentsApi.Appointment>;
  patientName: string;
  onClose: () => void;
  onCompleted: (appointment: appointmentsApi.Appointment) => void;
}

/**
 * Audit CLN-13 (finish plan D9, MVP v1.61.1 §8 rule 16): no closed appointment without a record. Staff close an appointment by closing its visit;
 * an Owner or Admin may close one that has no visit, with a reason that is kept on the appointment, audited and listed in *Visits to invoice*.
 * Mounted while open, so every opening starts with an empty reason.
 */
export function CompleteWithoutVisitDialog({ complete, patientName, onClose, onCompleted }: CompleteWithoutVisitDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();
  const valid = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      onCompleted(await complete(trimmed));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('appointments.complete_without_visit.title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} disabled={!valid} onClick={() => void submit()}>{t('appointments.complete_without_visit.confirm')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <p className="text-sm text-text-secondary">{t('appointments.complete_without_visit.hint', { name: patientName })}</p>
        <Textarea
          name="complete_reason"
          label={t('appointments.complete_without_visit.reason')}
          hint={t('appointments.complete_without_visit.reason_hint', { min: REASON_MIN, max: REASON_MAX })}
          required
          maxLength={REASON_MAX}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Modal>
  );
}

export default CompleteWithoutVisitDialog;
