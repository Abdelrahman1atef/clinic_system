import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CalendarPlus, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as patientsApi from '../api/patients';
import * as consentApi from '../api/consent';
import { isApiError } from '../api/client';
import { Alert, Badge, Button, Card, PageHeader, useToast } from '../components/ui';
import PatientForm, { type PatientFormExtras } from '../components/patients/PatientForm';
import { EMPTY_PATIENT_FORM, toCreateInput, type PatientFormValues } from '../components/patients/form-values';
import { useSavePatientPhoto } from '../components/patients/useSavePatientPhoto';
import { registrationConsentInput } from '../components/messages/consent';
import type { RegisterPrefillState } from '../components/patients/searchHelpers';

const DUPLICATE_DEBOUNCE_MS = 500;
const DUPLICATE_FIELDS = new Set(['phone', 'first_name', 'last_name', 'national_id', 'first_name_ar', 'last_name_ar', 'date_of_birth']);
/** The consent warning stays long enough to reach its *Open Messages* action after the page changes. */
const CONSENT_WARNING_MS = 10_000;

export default function AddPatient() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { can } = usePermissions();
  const toast = useToast();
  // Owner's request 2026-11-23: *Register new patient* from a search with no match brings the typed name or phone.
  const location = useLocation();
  const prefill = (location.state as RegisterPrefillState | null)?.prefill;
  const initialValues = useMemo(() => ({ ...EMPTY_PATIENT_FORM, ...prefill }), [prefill]);
  const canBook = can('appointments', 'create');
  const [duplicates, setDuplicates] = useState<patientsApi.DuplicateMatch[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savePhoto = useSavePatientPhoto();

  const checkDuplicates = useCallback((next: PatientFormValues) => {
    const { phone, first_name, last_name } = next;
    if (!phone.trim() || !first_name.trim() || !last_name.trim()) {
      setDuplicates([]);
      return;
    }
    patientsApi
      .duplicates({
        phone, first_name, last_name,
        ...(next.national_id.trim() ? { national_id: next.national_id.trim() } : {}),
        ...(next.first_name_ar.trim() && next.last_name_ar.trim() && next.date_of_birth ? { first_name_ar: next.first_name_ar.trim(), last_name_ar: next.last_name_ar.trim(), date_of_birth: next.date_of_birth } : {}),
      })
      .then(setDuplicates)
      .catch(() => setDuplicates([]));
  }, []);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  const onValuesChange = (next: PatientFormValues, field: string) => {
    if (!DUPLICATE_FIELDS.has(field)) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => checkDuplicates(next), DUPLICATE_DEBOUNCE_MS);
  };

  /**
   * 024 US6 (FR-027, MVP v1.19 §14 rule 19): the communication choices are recorded once the patient exists — only when
   * one differs from the defaults (one audited consent change). A refusal never undoes the registration: the user is
   * warned and offered the patient's *Messages* tab, where the choices can be recorded again.
   */
  const saveConsent = async (patientId: string, choices: PatientFormExtras['consent']) => {
    const input = registrationConsentInput(choices);
    if (!input) return;
    try {
      await consentApi.update(patientId, input);
    } catch (err) {
      toast.show({
        variant: 'warning',
        duration: CONSENT_WARNING_MS,
        message: t('consent.registration_failed', { reason: isApiError(err) ? err.message : t('errors.unexpected') }),
        action: { label: t('consent.open_messages'), onClick: () => navigate(`/patients/${patientId}?tab=messages`) },
      });
    }
  };

  // 021 US18: the chosen photo is uploaded once the patient exists.
  const register = async (values: PatientFormValues, extras: PatientFormExtras) => {
    const patient = await patientsApi.create(toCreateInput(values, user?.branch_id ?? ''));
    await savePhoto(patient.id, extras.photo);
    await saveConsent(patient.id, extras.consent);
    return patient;
  };

  const submit = async (values: PatientFormValues, extras: PatientFormExtras) => {
    const patient = await register(values, extras);
    navigate(`/patients/${patient.id}`);
  };

  // 014 P1 (S008-1 / S008-3): straight into the booking dialog — for the new patient, or for an existing match.
  const book = (patient: Pick<patientsApi.Patient, 'id' | 'patient_number' | 'first_name' | 'last_name' | 'phone'>) =>
    navigate('/appointments', { state: { bookPatient: patient } });

  const submitAndBook = async (values: PatientFormValues, extras: PatientFormExtras) => {
    book(await register(values, extras));
  };

  // 037 (MVP v1.33 §8 rule 21; reception note N13): register and open the walk-in check-in on the new patient's page.
  const submitAndCheckIn = async (values: PatientFormValues, extras: PatientFormExtras) => {
    const patient = await register(values, extras);
    navigate(`/patients/${patient.id}?walk_in=1`);
  };

  const duplicateWarning =
    duplicates.length > 0 ? (
      // todo-later F-009: the warning sticks to the top of the visible page, so it stays in view while the phone (further down the form) is typed
      <div className="sticky top-ds-3 z-20 rounded-md shadow-sm" data-testid="duplicate-warning" aria-live="polite">
        <Alert variant="warning">
          <p className="mb-ds-1 font-semibold">{t('add_patient.duplicate_warning')}</p>
          <ul className="list-inside list-disc">
            {duplicates.map((d) => (
              <li key={d.id}>
                <Link to={`/patients/${d.id}`} target="_blank" rel="noreferrer" className="underline">
                  {d.first_name} {d.last_name} — {d.patient_number}
                </Link>{' '}
                <span dir="ltr">({d.phone})</span>
                {d.matched_on?.includes('national_id') && <Badge variant="danger" className="ms-ds-1">{t('add_patient.same_national_id')}</Badge>}
                {/* 013 B008-3: an inactive or deceased match is easy to miss — say so. */}
                {d.status !== 'active' && (
                  <Badge variant="warning" className="ms-ds-1">
                    {t(`patients.status_${d.status}`)}
                  </Badge>
                )}
                {canBook && (
                  <Button variant="ghost" size="sm" className="ms-ds-2" onClick={() => book(d)}>
                    <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                    {t('add_patient.book_for_patient')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      </div>
    ) : null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={t('add_patient.title')}
        icon={<UserPlus />}
        actions={
          <Button variant="secondary" onClick={() => navigate(-1)}>
            {t('common.cancel')}
          </Button>
        }
      />

      <Card>
        <PatientForm
          initialValues={initialValues}
          submitLabel={t('add_patient.submit')}
          onSubmit={submit}
          photo={{ currentUrl: null }}
          consent={{ readOnly: !can('patients', 'update') }}
          secondarySubmit={
            canBook
              ? [
                  { label: t('add_patient.register_and_book'), onSubmit: submitAndBook },
                  { label: t('add_patient.register_and_check_in'), onSubmit: submitAndCheckIn },
                ]
              : undefined
          }
          onValuesChange={onValuesChange}
          notice={duplicateWarning}
        />
      </Card>
    </div>
  );
}
