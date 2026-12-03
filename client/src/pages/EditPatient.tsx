import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { UserPen, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { Alert, Button, Card, EmptyState, PageHeader, Skeleton, useToast } from '../components/ui';
import PatientForm, { type PatientFormExtras } from '../components/patients/PatientForm';
import { useSavePatientPhoto } from '../components/patients/useSavePatientPhoto';
import { CoverageDialog } from '../components/patients/CoverageDialog';
import { changedFields, toFormValues, type PatientFormValues } from '../components/patients/form-values';
import { personNames } from '../utils/names';

/**
 * Spec §7 patient update (013 B008-2): the registration form pre-filled with the stored values. Only the
 * fields the user changed are sent; the server validates and audits the update (before/after diff).
 */
export default function EditPatient() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const completing = searchParams.get('complete') === '1';
  const returnTo = searchParams.get('returnTo');
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 021 US19 (contracts/ui.md §11): the file type and insurance are kept apart from the form, with their history.
  const [coverageOpen, setCoverageOpen] = useState(false);
  const savePhoto = useSavePatientPhoto();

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

  const submit = async (values: PatientFormValues, extras: PatientFormExtras) => {
    if (!initial) return;
    const patch = changedFields(initial, values);
    // Audit C4-27: the file as it was loaded - a file another user changed since answers 409 instead of losing their allergy.
    if (Object.keys(patch).length > 0) await patientsApi.update(id, { ...patch, ...(patient?.updated_at ? { expected_updated_at: patient.updated_at } : {}) });
    // 021 US18: a new photo is uploaded after the fields (a refused photo keeps the saved fields).
    await savePhoto(id, extras.photo);
    toast.show({ variant: 'success', message: t('edit_patient.saved') });
    const safeReturnTo = returnTo?.startsWith(`/encounters/`) && !returnTo.startsWith('//') ? returnTo : `/patients/${id}`;
    navigate(safeReturnTo);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={t('edit_patient.title')}
        subtitle={patient ? `${patient.first_name} ${patient.last_name} · ${patient.patient_number}` : undefined}
        icon={<UserPen />}
        actions={
          <>
            {patient && (
              <Button variant="secondary" onClick={() => setCoverageOpen(true)}>
                <Wallet className="h-4 w-4" aria-hidden="true" />
                {t('coverage.title')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate(-1)}>
              {t('common.cancel')}
            </Button>
          </>
        }
      />
      {patient && (
        <CoverageDialog
          open={coverageOpen}
          patient={{ id: patient.id, name: personNames(patient, i18n.language).primary }}
          onClose={() => setCoverageOpen(false)}
        />
      )}
      {error && <Alert variant="error" className="mb-ds-5">{error}</Alert>}
      {completing && !error && <Alert variant="warning" className="mb-ds-5">{t('patients.complete_details')}</Alert>}
      <Card>
        {loading ? (
          <div className="space-y-ds-3">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
            <Skeleton variant="block" />
          </div>
        ) : initial ? (
          <PatientForm
            initialValues={initial}
            submitLabel={t('edit_patient.submit')}
            onSubmit={submit}
            photo={{ currentUrl: patient?.photo_url ?? null }}
            // 026 (D21, FR-048a): required only when the patient already had the value — an incomplete patient's
            // edit saves the rest without blocking on the field `?complete=1` highlights.
            requireDob={!!initial.date_of_birth}
            requireGender={!!initial.gender}
            focusField={completing ? (!initial.date_of_birth ? 'date_of_birth' : !initial.gender ? 'gender' : null) : null}
          />
        ) : (
          <EmptyState title={t('patient_profile.not_found')} />
        )}
      </Card>
    </div>
  );
}
