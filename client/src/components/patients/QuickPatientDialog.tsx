import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../../api/patients';
import { ApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { localToday } from '../../utils/date';
import { Alert, Badge, Button, Input, Modal, SegmentedControl } from '../ui';
import { EMPTY_PATIENT_FORM, isAfterToday, prefillFromQuery, toCreateInput, type PatientFormValues } from './form-values';
import { genderOptions } from './gender';

export interface QuickPatientDialogProps {
  open: boolean;
  onClose: () => void;
  /** What the user typed in the picker: digits start the phone, words start the name. */
  query?: string;
  /** The new patient, or the existing match the user chose (*Use this patient*). */
  onCreated: (patient: patientsApi.Patient) => void;
}

const DUPLICATE_DEBOUNCE_MS = 500;

/**
 * 015 R11 (S008-2): register a walk-in from inside the booking dialog — the five fields the front desk has at hand,
 * with the same duplicate check as *Add patient*. The full form stays on the patient's profile.
 */
export default function QuickPatientDialog({ open, onClose, query = '', onCreated }: QuickPatientDialogProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const form = useFieldErrors();
  const [values, setValues] = useState<PatientFormValues>(EMPTY_PATIENT_FORM);
  const [duplicates, setDuplicates] = useState<patientsApi.DuplicateMatch[]>([]);
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    form.reset();
    setDuplicates([]);
    setValues({ ...EMPTY_PATIENT_FORM, ...prefillFromQuery(query) });
    // Starts from the query each time the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const checkDuplicates = (next: PatientFormValues) => {
    if (timer.current) clearTimeout(timer.current);
    if (!next.phone.trim() || !next.first_name.trim() || !next.last_name.trim()) {
      setDuplicates([]);
      return;
    }
    timer.current = setTimeout(() => {
      patientsApi
        .duplicates({
          phone: next.phone, first_name: next.first_name, last_name: next.last_name,
          ...(next.national_id?.trim() ? { national_id: next.national_id.trim() } : {}),
        })
        .then(setDuplicates)
        .catch(() => setDuplicates([]));
    }, DUPLICATE_DEBOUNCE_MS);
  };

  const setField = (name: keyof PatientFormValues, value: string) => {
    const next = { ...values, [name]: value };
    setValues(next);
    form.clearField(name);
    if (name === 'phone' || name === 'first_name' || name === 'last_name') checkDuplicates(next);
  };

  // A prefilled query that already holds a complete name and phone is checked on open.
  useEffect(() => {
    if (open) checkDuplicates({ ...EMPTY_PATIENT_FORM, ...prefillFromQuery(query) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    form.reset();
    // 048 (MVP v1.46 §7 `date_of_birth` row): a typed date after today is refused on the field before anything is sent.
    if (isAfterToday(values.date_of_birth)) {
      form.setFromError(new ApiError(400, t('errors.validation_failed'), { date_of_birth: t('add_patient.dob_future') }));
      return;
    }
    setSaving(true);
    try {
      onCreated(await patientsApi.create(toCreateInput(values, user?.branch_id ?? '')));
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
      title={t('patients.quick_register_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="quick-patient-form" isLoading={saving}>
            {t('patients.quick_register_submit')}
          </Button>
        </>
      }
    >
      <form id="quick-patient-form" onSubmit={submit} className="space-y-ds-5" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {duplicates.length > 0 && (
          <Alert variant="warning">
            <p className="mb-ds-1 font-semibold">{t('add_patient.duplicate_warning')}</p>
            <ul className="space-y-ds-1">
              {duplicates.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-ds-2">
                  <span>
                    {d.first_name} {d.last_name} - {d.patient_number}
                  </span>
                  <span dir="ltr" className="text-sm">({d.phone})</span>
                  {d.status !== 'active' && <Badge variant="warning">{t(`patients.status_${d.status}`)}</Badge>}
                  <Button variant="secondary" size="sm" onClick={() => onCreated(d as unknown as patientsApi.Patient)}>
                    {t('patients.use_this_patient')}
                  </Button>
                </li>
              ))}
            </ul>
          </Alert>
        )}
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input required label={t('add_patient.first_name')} name="first_name" value={values.first_name} error={form.fieldErrors.first_name} onChange={(e) => setField('first_name', e.target.value)} />
          <Input required label={t('add_patient.last_name')} name="last_name" value={values.last_name} error={form.fieldErrors.last_name} onChange={(e) => setField('last_name', e.target.value)} />
          <Input required type="tel" dir="ltr" label={t('add_patient.phone')} name="phone" value={values.phone} error={form.fieldErrors.phone} onChange={(e) => setField('phone', e.target.value)} />
          {/* 048 (MVP v1.46 §7, owner decision D2): the browser's calendar, offering no day after today. */}
          <Input required type="date" label={t('add_patient.dob')} name="date_of_birth" max={localToday()} value={values.date_of_birth} error={form.fieldErrors.date_of_birth} onChange={(e) => setField('date_of_birth', e.target.value)} />
          {/* 048: required to register (the server's rule, MVP v1.14) — marked so, and a second click keeps the choice. */}
          <SegmentedControl
            label={t('add_patient.gender')}
            name="gender"
            required
            value={values.gender || null}
            error={form.fieldErrors.gender}
            onChange={(value) => setField('gender', value ?? '')}
            options={genderOptions(t)}
          />
        </div>
      </form>
    </Modal>
  );
}
