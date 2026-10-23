import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type * as appointmentsApi from '../../api/appointments';
import { isApiError } from '../../api/client';
import { Alert, Button, Modal, Textarea } from '../ui';

/** MVP v1.35 §8 rule 22: the reason is required, 3–300 characters (the server checks it again). */
const REASON_MIN = 3;
const REASON_MAX = 300;

export interface AdmitUnpaidDialogProps {
  /** Sends the reason (`appointmentsApi.admitUnpaid` for the appointment) — given by the caller, so this lazy chunk carries no API code. */
  admit: (reason: string) => Promise<appointmentsApi.Appointment>;
  /** The patient's name in the interface language. */
  patientName: string;
  onClose: () => void;
  /** The patient is in the waiting room (the appointment as the server answered it). */
  onAdmitted: (appointment: appointmentsApi.Appointment) => void;
}

/**
 * 039 (MVP v1.35 §8 rule 22; owner decision 3): *Let in without payment* — anyone at the desk who may update the appointment
 * moves a patient waiting to pay to the waiting room, with a reason that is kept on the appointment and in the audit log.
 * Mounted while open, so every opening starts with an empty reason; loaded on demand (rarely opened — the clinic bundle's budget).
 */
export function AdmitUnpaidDialog({ admit, patientName, onClose, onAdmitted }: AdmitUnpaidDialogProps) {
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
      onAdmitted(await admit(trimmed));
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
      title={t('appointments.admit_unpaid.title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} disabled={!valid} onClick={() => void submit()}>{t('appointments.admit_unpaid.confirm')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('appointments.admit_unpaid.hint', { name: patientName })}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Textarea
          name="admit_unpaid_reason"
          label={t('appointments.admit_unpaid.reason')}
          hint={t('appointments.admit_unpaid.reason_hint', { min: REASON_MIN, max: REASON_MAX })}
          required
          rows={3}
          maxLength={REASON_MAX}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Modal>
  );
}

export default AdmitUnpaidDialog;
