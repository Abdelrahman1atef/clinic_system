import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { UserPen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { Alert, Button, Card, EmptyState, PageHeader, Skeleton, useToast } from '../components/ui';
import PatientForm from '../components/patients/PatientForm';
import { changedFields, toFormValues, type PatientFormValues } from '../components/patients/form-values';

/**
 * Spec §7 patient update (013 B008-2): the registration form pre-filled with the stored values. Only the
 * fields the user changed are sent; the server validates and audits the update (before/after diff).
 */
export default function EditPatient() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const toast = useToast();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    patientsApi
      .get(id)
      .then((p) => {
        if (!cancelled) setPatient(p);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) && err.status !== 404 ? err.message : null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const initial = useMemo(() => (patient ? toFormValues(patient) : null), [patient]);

  const submit = async (values: PatientFormValues) => {
    if (!initial) return;
    const patch = changedFields(initial, values);
    if (Object.keys(patch).length > 0) await patientsApi.update(id, patch);
    toast.show({ variant: 'success', message: t('edit_patient.saved') });
    navigate(`/patients/${id}`);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={t('edit_patient.title')}
        subtitle={patient ? `${patient.first_name} ${patient.last_name} · ${patient.patient_number}` : undefined}
        icon={<UserPen />}
        actions={
          <Button variant="secondary" onClick={() => navigate(-1)}>
            {t('common.cancel')}
          </Button>
        }
      />
      {error && <Alert variant="error" className="mb-ds-5">{error}</Alert>}
      <Card>
        {loading ? (
          <div className="space-y-ds-3">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
            <Skeleton variant="block" />
          </div>
        ) : initial ? (
          <PatientForm initialValues={initial} submitLabel={t('edit_patient.submit')} onSubmit={submit} />
        ) : (
          <EmptyState title={t('patient_profile.not_found')} />
        )}
      </Card>
    </div>
  );
}
