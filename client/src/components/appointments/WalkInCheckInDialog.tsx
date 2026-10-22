import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as appointmentsApi from '../../api/appointments';
import * as providersApi from '../../api/providers';
import { isApiError } from '../../api/client';
import { localToday } from '../../utils/date';
import { Alert, Button, Input, Modal, Select } from '../ui';
import { NoProvidersNotice } from './NoProvidersNotice';

export interface WalkInCheckInDialogProps {
  open: boolean;
  patientId: string;
  onClose: () => void;
  /** The walk-in was booked into the next free slot today and checked in. */
  onDone: (appointment: appointmentsApi.Appointment) => void;
}

/**
 * A walk-in for staff who may book appointments but not open visits (the receptionist): the patient is booked into
 * the chosen provider's next free slot today (source *walk-in*) and checked in at once, so the provider starts the
 * visit from that appointment. No new endpoint and no permission change — it is a booking plus the check-in.
 */
export function WalkInCheckInDialog({ open, patientId, onClose, onDone }: WalkInCheckInDialogProps) {
  const { t, i18n } = useTranslation();
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [providerId, setProviderId] = useState('');
  const [complaint, setComplaint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setComplaint('');
    setProvidersLoaded(false);
    providersApi
      .list()
      .then((rows) => {
        setProviders(rows);
        // Reception notes N1 (2026-10-19): with several doctors the first one was picked silently and a patient went to the
        // wrong doctor unless someone noticed — now reception chooses; a clinic with one doctor still gets them at once.
        setProviderId((current) => current || (rows.length === 1 ? rows[0].id : ''));
        setProvidersLoaded(true);
      })
      .catch((err) => {
        // Reception walk (US-REC-04): a failed load used to leave a silent empty list.
        setProviders([]);
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
  }, [open, t]);

  const submit = async () => {
    if (!providerId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const today = localToday();
      const slot = await appointmentsApi.nextAvailable({ provider_id: providerId, from: today });
      if (!slot || slot.date.slice(0, 10) !== today) {
        setError(t('patient_profile.walk_in_checkin.no_slot'));
        return;
      }
      const booked = await appointmentsApi.book({
        patient_id: patientId,
        provider_id: providerId,
        date: today,
        start_time: slot.start_time,
        duration: slot.duration,
        type: 'new',
        source: 'walk_in',
        ...(complaint.trim() ? { chief_complaint: complaint.trim() } : {}),
      });
      const checkedIn = await appointmentsApi.checkIn(booked.id);
      onDone(checkedIn);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('patient_profile.walk_in_checkin.title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} disabled={!providerId} onClick={submit}>{t('patient_profile.walk_in_checkin.confirm')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('patient_profile.walk_in_checkin.hint')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {providersLoaded && providers.length === 0 && <NoProvidersNotice />}
        <Select
          name="walk_in_provider"
          label={t('appointments.provider')}
          value={providerId}
          onChange={(e) => setProviderId(e.target.value)}
          placeholder={providers.length > 1 ? t('patient_profile.walk_in_checkin.choose_provider') : undefined}
          options={providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))}
        />
        <Input name="walk_in_complaint" label={t('encounter.chief_complaint')} value={complaint} onChange={(e) => setComplaint(e.target.value)} />
      </div>
    </Modal>
  );
}

export default WalkInCheckInDialog;
