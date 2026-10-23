import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as appointmentsApi from '../../api/appointments';
import type * as invoicesApi from '../../api/invoices';
import type * as patientsApi from '../../api/patients';
import * as providersApi from '../../api/providers';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Checkbox, Input, Modal, Select } from '../ui';
import PatientPicker from '../patients/PatientPicker';
import { NoProvidersNotice } from './NoProvidersNotice';

export interface WalkInCheckInDialogProps {
  open: boolean;
  /** The patient; without it (037: the waiting room's *Walk-in*) the dialog starts with the patient search. */
  patientId?: string;
  onClose: () => void;
  /** The walk-in was booked into the next free slot today and checked in. */
  onDone: (appointment: appointmentsApi.Appointment) => void;
  /** 037: the consultation is to be collected now — the caller opens the payment dialog on this check-in invoice. */
  onPay?: (invoice: invoicesApi.Invoice) => void;
}

/**
 * A walk-in for staff who may book appointments but not open visits (the receptionist): the patient is booked into
 * the chosen provider's next free slot today (source *walk-in*) and checked in at once, so the provider starts the
 * visit from that appointment. No new endpoint and no permission change — it is a booking plus the check-in.
 * 037 (MVP v1.33 §8 rule 21, owner decision D4): it shows the consultation fee of the visit category and, for who may invoice and
 * take payments, offers *Take the consultation fee now* (ticked) — the check-in invoice is then prepared and handed to the payment.
 * 039 (MVP v1.35 §8 rule 22): while the clinic collects before the waiting room the box is ticked and locked, and a check-in that
 * waits at the desk always goes on to the payment.
 */
export function WalkInCheckInDialog({ open, patientId, onClose, onDone, onPay }: WalkInCheckInDialogProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [providerId, setProviderId] = useState('');
  const [picked, setPicked] = useState<patientsApi.Patient | null>(null);
  const [complaint, setComplaint] = useState('');
  // The fee answered for one patient and doctor (`key`); another pair shows none until its own answer arrives. 039: with whether the
  // clinic collects it before the waiting room.
  const [feeOf, setFeeOf] = useState<{ key: string; fee: string | null; required: boolean }>({ key: '', fee: null, required: false });
  const [collect, setCollect] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patient = patientId ?? picked?.id ?? null;
  const feeKey = open && patient && providerId ? `${patient}:${providerId}` : '';
  const fee = feeKey && feeOf.key === feeKey ? feeOf.fee : null;
  const mayCollect = !!onPay && can('invoices', 'create') && can('payments', 'create');
  const offerCollect = mayCollect && fee !== null && Number(fee) > 0;
  // 039 (MVP v1.35 §8 rule 22): payment before the waiting room — the fee is then not optional (the check-in waits at the desk).
  const collectRequired = offerCollect && feeOf.key === feeKey && feeOf.required;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setComplaint('');
    setPicked(null);
    setCollect(true);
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

  // 037: the fee of the visit category for this patient and doctor today (§12 rule 14) — `null` until both are known.
  useEffect(() => {
    if (!feeKey || !patient) return;
    let cancelled = false;
    appointmentsApi
      .visitCategory({ patient_id: patient, provider_id: providerId, date: localToday() })
      .then((info) => {
        if (!cancelled) setFeeOf({ key: feeKey, fee: info.consultation_fee ?? null, required: info.checkin_payment_required === true });
      })
      .catch(() => {
        if (!cancelled) setFeeOf({ key: feeKey, fee: null, required: false });
      });
    return () => {
      cancelled = true;
    };
  }, [feeKey, patient, providerId]);

  const submit = async () => {
    if (!providerId || !patient || busy) return;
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
        patient_id: patient,
        provider_id: providerId,
        date: today,
        start_time: slot.start_time,
        duration: slot.duration,
        type: 'new',
        source: 'walk_in',
        ...(complaint.trim() ? { chief_complaint: complaint.trim() } : {}),
      });
      const checkedIn = await appointmentsApi.checkIn(booked.id);
      // 039 (MVP v1.35 §8 rule 22): a check-in that waits at the desk always goes on to the payment (for who may take it); without
      // the grants the patient waits there for a colleague, or to be let in.
      const atDesk = checkedIn.status === 'awaiting_payment';
      const invoice = mayCollect && (atDesk || (offerCollect && collect)) ? (await appointmentsApi.checkInInvoice(booked.id)).invoice : null;
      onDone(checkedIn);
      if (invoice) onPay?.(invoice);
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
          <Button isLoading={busy} disabled={!providerId || !patient} onClick={submit}>{t('patient_profile.walk_in_checkin.confirm')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('patient_profile.walk_in_checkin.hint')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {!patientId && <PatientPicker value={picked} onChange={setPicked} label={t('patient_profile.walk_in_checkin.patient')} />}
        {providersLoaded && providers.length === 0 && <NoProvidersNotice />}
        <Select
          name="walk_in_provider"
          label={t('appointments.provider')}
          value={providerId}
          onChange={(e) => setProviderId(e.target.value)}
          placeholder={providers.length > 1 ? t('patient_profile.walk_in_checkin.choose_provider') : undefined}
          options={providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))}
        />
        {fee !== null && Number(fee) > 0 && (
          <p className="text-md text-text" data-testid="walk-in-fee">
            {t('patient_profile.walk_in_checkin.fee', { amount: formatMoney(fee, user?.organization?.currency ?? 'SAR', i18n.language) })}
          </p>
        )}
        {offerCollect && (
          <div>
            <Checkbox
              name="walk_in_collect"
              label={t('patient_profile.walk_in_checkin.collect')}
              checked={collect || collectRequired}
              disabled={collectRequired}
              onChange={(e) => setCollect(e.target.checked)}
            />
            {collectRequired && <p className="mt-ds-1 text-sm text-text-secondary">{t('patient_profile.walk_in_checkin.collect_required')}</p>}
          </div>
        )}
        <Input name="walk_in_complaint" label={t('encounter.chief_complaint')} value={complaint} onChange={(e) => setComplaint(e.target.value)} />
      </div>
    </Modal>
  );
}

export default WalkInCheckInDialog;
