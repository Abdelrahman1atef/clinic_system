import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../../api/patients';
import { isApiError } from '../../api/client';
import { ALLERGY_OPTIONS } from '../patients/medical-options';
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
  const options = usePatientCatalogOptions('allergy', ALLERGY_OPTIONS, !!patient);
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

  return (
    <Card title={title} actions={editable && <Button size="sm" variant="secondary" isLoading={busy && !patient} onClick={open}>{t('common.edit')}</Button>}>
      <p dir="auto" className="break-words">{summary || '—'}</p>
      <Modal open={!!patient} onClose={() => { if (!busy) setPatient(null); }} title={title}
        footer={<Button isLoading={busy} onClick={save}>{t('common.save')}</Button>}>
        <ChipListInput name="visit-allergies" label={title} hint={t('add_patient.list_hint')} options={options} value={allergies} onChange={setAllergies} disabled={busy} />
      </Modal>
    </Card>
  );
}
