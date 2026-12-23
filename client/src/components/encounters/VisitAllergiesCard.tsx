import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../../api/patients';
import { isApiError } from '../../api/client';
import { usePatientCatalogOptions } from '../patients/usePatientCatalogOptions';
import { Button, Card, ChipListInput, Modal, useToast } from '../ui';

export function VisitAllergiesCard({ patientId, summary, editable, onSaved }: {
  patientId: string;
  summary: string | null;
  editable: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  // #534: the catalogue's allergy rows are the only suggestions (no client array any more)
  const options = usePatientCatalogOptions('allergy', [], !!patient);
  const [allergies, setAllergies] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const title = t('encounter.alert_allergies');
  const fail = (error: unknown) => toast.show({ variant: 'error', message: isApiError(error) ? error.message : t('errors.unexpected') });

  const open = async () => {
    setBusy(true);
    try {
      const fresh = await patientsApi.get(patientId);
      setAllergies(fresh.allergies ?? []);
      setPatient(fresh);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!patient) return;
    setBusy(true);
    try {
      await patientsApi.update(patient.id, { allergies, expected_updated_at: patient.updated_at });
      setPatient(null);
      onSaved();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const confirmNoneKnown = async () => {
    setBusy(true);
    try {
      const fresh = await patientsApi.get(patientId);
      if ((fresh.allergies ?? []).length > 0) {
        setAllergies(fresh.allergies ?? []);
        setPatient(fresh);
        return;
      }
      await patientsApi.update(fresh.id, { allergy_status: 'none_known', expected_updated_at: fresh.updated_at });
      toast.show({ variant: 'success', message: t('patients.allergy_status.none_known') });
      onSaved();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={title} actions={editable && <div className="flex flex-wrap items-center gap-ds-2">
      {!summary && <Button size="sm" variant="secondary" isLoading={busy && !patient} onClick={() => void confirmNoneKnown()}>{t('patients.allergy_status.none_known')}</Button>}
      <Button size="sm" variant="secondary" isLoading={busy && !patient} onClick={open}>{t('common.edit')}</Button>
    </div>}>
      <p dir="auto" className="break-words">{summary || '—'}</p>
      <Modal open={!!patient} onClose={() => { if (!busy) setPatient(null); }} title={title} size="lg" className="min-h-[min(70dvh,640px)]"
        footer={<Button isLoading={busy} onClick={save}>{t('common.save')}</Button>}>
        <ChipListInput name="visit-allergies" label={title} hint={t('add_patient.list_hint')} options={options} value={allergies} onChange={setAllergies} disabled={busy} />
      </Modal>
    </Card>
  );
}
