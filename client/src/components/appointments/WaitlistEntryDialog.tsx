import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as waitlistApi from '../../api/waitlist';
import * as patientsApi from '../../api/patients';
import * as providersApi from '../../api/providers';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import PatientPicker from '../patients/PatientPicker';
import { Alert, Button, Input, Modal, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface WaitlistPrefill {
  patient?: patientsApi.Patient | null;
  provider_id?: string;
  preferred_date?: string;
}

export interface WaitlistEntryDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after the entry was added (the caller refreshes and confirms). */
  onAdded: () => void;
  providers: providersApi.Provider[];
  /** 014 P4 (S007-7): what the booking dialog already knew. */
  initial?: WaitlistPrefill;
}

const emptyDraft = { provider_id: '', preferred_date: '', preferred_time: 'any' as waitlistApi.WaitlistPreferredTime, notes: '' };

/** Spec §8 Waitlist: add a patient with preferences (the Waitlist page and *Add to waitlist* in booking). */
export function WaitlistEntryDialog({ open, onClose, onAdded, providers, initial }: WaitlistEntryDialogProps) {
  const { t, i18n } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [patient, setPatient] = useState<patientsApi.Patient | null>(initial?.patient ?? null);
  const [draft, setDraft] = useState(emptyDraft);

  useEffect(() => {
    if (!open) return;
    form.reset();
    setPatient(initial?.patient ?? null);
    setDraft({ ...emptyDraft, provider_id: initial?.provider_id ?? '', preferred_date: initial?.preferred_date ?? '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    setSaving(true);
    form.reset();
    try {
      await waitlistApi.add({
        patient_id: patient.id,
        provider_id: draft.provider_id || undefined,
        preferred_date: draft.preferred_date || undefined,
        preferred_time: draft.preferred_time,
        notes: draft.notes || undefined,
      });
      onAdded();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('waitlist.add')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="waitlist-form" isLoading={saving} disabled={!patient}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="waitlist-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <PatientPicker value={patient} onChange={setPatient} onError={form.setFromError} />
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Select name="provider_id" label={t('appointments.provider')} value={draft.provider_id} onChange={(e) => setDraft({ ...draft, provider_id: e.target.value })} options={[{ value: '', label: t('waitlist.any_provider') }, ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))]} />
          <Input type="date" name="preferred_date" dir="ltr" label={t('waitlist.preferred_date')} value={draft.preferred_date} error={form.fieldErrors.preferred_date} onChange={(e) => setDraft({ ...draft, preferred_date: e.target.value })} />
          <Select name="preferred_time" label={t('waitlist.preferred_time')} value={draft.preferred_time} onChange={(e) => setDraft({ ...draft, preferred_time: e.target.value as waitlistApi.WaitlistPreferredTime })} options={waitlistApi.WAITLIST_PREFERRED_TIMES.map((v) => ({ value: v, label: t(`waitlist.times.${v}`) }))} />
          <SuggestedTextarea suggestions="appointment_notes" name="notes" label={t('appointments.notes')} value={draft.notes} onValueChange={(notes) => setDraft({ ...draft, notes })} rows={2} />
        </div>
      </form>
    </Modal>
  );
}

export default WaitlistEntryDialog;
