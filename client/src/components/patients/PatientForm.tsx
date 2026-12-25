import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { localToday } from '../../utils/date';
import { Alert, Button, Checkbox, ChipListInput, Input, SegmentedControl, Select, Textarea } from '../ui';
import { NATIONAL_ID_TYPES } from './identity';
import { isAfterToday, joinList, splitList, type PatientFormValues } from './form-values';
import { genderOptions } from './gender';
import { CHRONIC_OPTIONS, MEDICATION_OPTIONS, PREGNANCY_STATUSES, TAG_OPTIONS } from './medical-options';
import { usePatientCatalogOptions } from './usePatientCatalogOptions';
import { CountryField } from './CountryField';
import { ConsentChoices } from './ConsentChoices';
import { PhotoPicker } from '../PhotoPicker';
import { DEFAULT_CONSENT_CHOICES, type ConsentChoicesValue } from '../messages/consent';

/** 021 US18: what the form hands over besides its values — the photo chosen (saved once the patient exists). */
export interface PatientFormExtras {
  photo: File | null;
  /** 024 US6 (FR-027): the communication choices at registration; `null` when the form does not offer them (editing). */
  consent: ConsentChoicesValue | null;
}

export interface PatientFormProps {
  initialValues: PatientFormValues;
  submitLabel: string;
  /** Throws the ApiError on refusal — the form shows it on the fields and in the banner. */
  onSubmit: (values: PatientFormValues, extras: PatientFormExtras) => Promise<void>;
  /** Called on every change (registration uses it for the duplicate check). */
  onValuesChange?: (values: PatientFormValues, changedField: string) => void;
  /** Rendered under the error banner (e.g. the duplicate warning). */
  notice?: ReactNode;
  /**
   * 014 S008-1: a second way to submit (e.g. *Register and book*), with the same validation and error handling. 037: several
   * (*Register and book*, *Register and check in*).
   */
  secondarySubmit?: SecondarySubmit | SecondarySubmit[];
  /** 021 US18 (FR-115): offer the photo — the stored one's address when editing (`null` without one). */
  photo?: { currentUrl: string | null };
  /** 024 US6 (FR-027): offer the communication choices — registration only; read-only without Patients Update. */
  consent?: { readOnly: boolean };
  /**
   * 026 (D21, FR-048a): date of birth and gender are required to register, but only required on an edit when the
   * patient already had that value — an incomplete patient's edit saves the other fields without blocking on them.
   * Registration (no prop) keeps the original always-required behaviour.
   */
  requireDob?: boolean;
  requireGender?: boolean;
  /** 026 (D21, FR-048a): the missing field to focus, from `?complete=1` (`EditPatient.tsx`). */
  focusField?: 'date_of_birth' | 'gender' | null;
}

type SecondarySubmit = { label: string; onSubmit: (values: PatientFormValues, extras: PatientFormExtras) => Promise<void> };

/** The patient registration form, shared by *Add patient* and *Edit patient* (013 B008-2, research R12). */
export default function PatientForm({
  initialValues, submitLabel, onSubmit, onValuesChange, notice, secondarySubmit, photo, consent, requireDob = true, requireGender = true, focusField,
}: PatientFormProps) {
  const { t } = useTranslation();
  // #534: the allergies come from the clinical catalogue alone - one list, the one the *الحساسية* tab shows and a clinic can curate
  const allergyOptions = usePatientCatalogOptions('allergy');
  const chronicOptions = usePatientCatalogOptions('chronic_condition', CHRONIC_OPTIONS);
  const { fieldErrors, banner, setFromError, clearField, reset, showFieldErrors } = useFieldErrors();
  const [values, setValues] = useState<PatientFormValues>(initialValues);
  // 'primary', or the label of the secondary action that runs.
  const [loading, setLoading] = useState<string | null>(null);
  const secondaries = secondarySubmit ? (Array.isArray(secondarySubmit) ? secondarySubmit : [secondarySubmit]) : [];
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [consentChoices, setConsentChoices] = useState<ConsentChoicesValue>(DEFAULT_CONSENT_CHOICES);
  const dobRef = useRef<HTMLInputElement>(null);
  const genderGroupRef = useRef<HTMLDivElement>(null);

  // 026 (D21, FR-048a): `?complete=1` focuses the first missing field.
  useEffect(() => {
    if (focusField === 'date_of_birth') dobRef.current?.focus();
    else if (focusField === 'gender') genderGroupRef.current?.querySelector('button')?.focus();
    // Once, on mount — the focus hint applies to the form's starting values only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setField = (name: string, value: string) => {
    const next = { ...values, [name]: value };
    // 053 phase 1b (MVP v1.51 §28 RX21): allergies on the list end *No known allergies* (the server would refuse both).
    if (name === 'allergies' && splitList(value).length > 0) next.allergy_status = '';
    setValues(next);
    onValuesChange?.(next, name);
    clearField(name);
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setField(e.target.name, e.target.value);

  const run = async (which: string, submit: (values: PatientFormValues, extras: PatientFormExtras) => Promise<void>) => {
    reset();
    // What the form can refuse itself is said on the field that caused it, named as the label on screen names it — never in the banner.
    const missing: Record<string, string> = {};
    if (!values.first_name.trim()) missing.first_name = t('common.field_required', { field: t('add_patient.first_name') });
    if (!values.last_name.trim()) missing.last_name = t('common.field_required', { field: t('add_patient.last_name') });
    if (!values.phone.trim()) missing.phone = t('common.field_required', { field: t('add_patient.phone') });
    // 048 (MVP v1.46 §7 `date_of_birth` row): required to register, and a typed date after today is refused — both on the field, before anything is sent.
    if (requireDob && !values.date_of_birth) missing.date_of_birth = t('common.field_required', { field: t('add_patient.dob') });
    else if (isAfterToday(values.date_of_birth)) missing.date_of_birth = t('add_patient.dob_future');
    // 026 (D21, FR-048a): a choice, so it is asked for as one.
    if (requireGender && !values.gender) missing.gender = t('common.field_choice_required', { field: t('add_patient.gender') });
    if (Object.keys(missing).length > 0) {
      showFieldErrors(missing);
      return;
    }
    setLoading(which);
    try {
      await submit(values, { photo: photoFile, consent: consent ? consentChoices : null });
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await run('primary', onSubmit);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-ds-6" noValidate>
      {/* A summary only when there is no field saying it better: the server's own sentence is kept, the generic one is not. */}
      {banner && Object.keys(fieldErrors).length === 0 && <Alert variant="error">{banner}</Alert>}
      {notice}

      <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-3">
        <Input required label={t('add_patient.first_name')} name="first_name" value={values.first_name} error={fieldErrors.first_name} onChange={handleChange} />
        <Input label={t('add_patient.middle_name')} name="middle_name" value={values.middle_name} error={fieldErrors.middle_name} onChange={handleChange} />
        <Input required label={t('add_patient.last_name')} name="last_name" value={values.last_name} error={fieldErrors.last_name} onChange={handleChange} />
      </div>

      {/* 037 (MVP v1.33 §7 rule 13; owner decision D3): identity as on the documents — the Arabic names as on the national ID,
          the ID number and its document; names are never translated. */}
      <div className="space-y-ds-3">
        <p className="text-sm text-text-secondary">{t('patients.identity.hint')}</p>
        <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-3">
          <Input dir="rtl" label={t('patients.identity.first_name_ar')} name="first_name_ar" value={values.first_name_ar} error={fieldErrors.first_name_ar} onChange={handleChange} />
          <Input dir="rtl" label={t('patients.identity.middle_name_ar')} name="middle_name_ar" value={values.middle_name_ar} error={fieldErrors.middle_name_ar} onChange={handleChange} />
          <Input dir="rtl" label={t('patients.identity.last_name_ar')} name="last_name_ar" value={values.last_name_ar} error={fieldErrors.last_name_ar} onChange={handleChange} />
        </div>
        <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
          <Input dir="ltr" maxLength={50} label={t('patients.identity.national_id')} name="national_id" value={values.national_id} error={fieldErrors.national_id} onChange={handleChange} />
          <Select
            label={t('patients.identity.national_id_type')}
            name="national_id_type"
            placeholder={t('patients.identity.choose_type')}
            value={values.national_id_type}
            error={fieldErrors.national_id_type}
            options={NATIONAL_ID_TYPES.map((value) => ({ value, label: t(`patients.identity.types.${value}`) }))}
            onChange={handleChange}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
        <Input required type="tel" dir="ltr" label={t('add_patient.phone')} name="phone" value={values.phone} error={fieldErrors.phone} onChange={handleChange} />
        <Input type="email" dir="ltr" label={t('add_patient.email')} name="email" value={values.email} error={fieldErrors.email} onChange={handleChange} />
        {/* 048 (MVP v1.46, owner decision D2): the browser's calendar stays; it offers no day after today. */}
        <Input
          ref={dobRef}
          required={requireDob}
          type="date"
          label={t('add_patient.dob')}
          name="date_of_birth"
          max={localToday()}
          value={values.date_of_birth}
          error={fieldErrors.date_of_birth}
          onChange={handleChange}
        />
        {/* 014 P2 (S001-2): one click, nothing preselected (013 B001-2); required to register (MVP v1.14).
            026 (D21, FR-048a): not required on an edit when the patient had no gender recorded (incomplete).
            048 (MVP v1.46 §7 `gender` row): a man / woman figure before each label. */}
        <div ref={genderGroupRef}>
          <SegmentedControl
            label={t('add_patient.gender')}
            name="gender"
            required={requireGender}
            value={values.gender || null}
            error={fieldErrors.gender}
            onChange={(value) => setField('gender', value ?? '')}
            options={genderOptions(t)}
          />
        </div>
        {/* 021 US18 (FR-115): a country of the ISO list, named in English and Arabic. */}
        <CountryField
          name="nationality"
          label={t('add_patient.nationality')}
          value={values.nationality}
          error={fieldErrors.nationality}
          onChange={(code) => setField('nationality', code)}
        />
        {/* 026 (D21, FR-048): the clinic's old file number — searchable (§7 rule 14), shown on the profile too. */}
        <Input
          label={t('patients.previous_file_number')}
          name="previous_file_number"
          value={values.previous_file_number}
          error={fieldErrors.previous_file_number}
          onChange={handleChange}
        />
        {/* 048 (MVP v1.46 §7 rule 12): without a photo the box shows the figure of the gender picked, live. */}
        {photo && (
          <PhotoPicker
            name="patient_photo"
            label={t('add_patient.photo')}
            personName={[values.first_name, values.last_name].filter(Boolean).join(' ')}
            gender={values.gender || null}
            currentUrl={photo.currentUrl}
            file={photoFile}
            onFile={setPhotoFile}
          />
        )}
      </div>

      <div className="border-t border-border pt-ds-5">
        <h3 className="mb-ds-4 text-md font-semibold text-text">{t('add_patient.emergency_contact')}</h3>
        <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
          <Input
            label={t('add_patient.emergency_contact_name')}
            name="emergency_contact_name"
            value={values.emergency_contact_name}
            error={fieldErrors.emergency_contact_name}
            onChange={handleChange}
          />
          <Input
            dir="ltr"
            label={t('add_patient.emergency_contact_phone')}
            name="emergency_contact_phone"
            value={values.emergency_contact_phone}
            error={fieldErrors.emergency_contact_phone}
            onChange={handleChange}
          />
        </div>
      </div>

      <div className="border-t border-border pt-ds-5">
        <h3 className="mb-ds-4 text-md font-semibold text-text">{t('add_patient.medical_info')}</h3>
        <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
          {(
            [
              ['allergies', allergyOptions],
              ['chronic_conditions', chronicOptions],
              ['current_medications', MEDICATION_OPTIONS],
              ['tags', TAG_OPTIONS],
            ] as const
          ).map(([field, options]) => (
            <ChipListInput
              key={field}
              name={field}
              label={t(`add_patient.${field}`)}
              hint={t('add_patient.list_hint')}
              options={options}
              value={splitList(values[field])}
              error={fieldErrors[field]}
              onChange={(next) => setField(field, joinList(next))}
            />
          ))}
        </div>
        {/* 053 phase 1b (MVP v1.51 §7, §28 RX21): an empty allergy list says whether the patient was asked — *No known
            allergies* is the answer; any allergy on the list makes the patient *listed* (the choice is not offered then). */}
        {splitList(values.allergies).length === 0 && (
          <Checkbox
            name="allergy_status"
            className="mt-ds-3"
            label={t('patients.allergy_status.none_known')}
            hint={t('patients.allergy_status.hint')}
            checked={values.allergy_status === 'none_known'}
            onChange={(e) => setField('allergy_status', e.target.checked ? 'none_known' : '')}
          />
        )}
        {fieldErrors.allergy_status && <p className="mt-ds-1 text-sm text-danger-text">{fieldErrors.allergy_status}</p>}
        {/* 053 phase 1b (RX21): a female patient's pregnancy flag — the prescription checks read it; the day it was recorded
            (today when left empty) and the expected due date for *Pregnant*. */}
        {values.gender === 'female' && (
          <div className="mt-ds-5 grid grid-cols-1 gap-ds-5 md:grid-cols-3" data-testid="pregnancy-fields">
            <SegmentedControl
              name="pregnancy_status"
              label={t('patients.pregnancy.label')}
              allowDeselect
              value={values.pregnancy_status || null}
              error={fieldErrors.pregnancy_status}
              onChange={(value) => setField('pregnancy_status', value ?? '')}
              options={PREGNANCY_STATUSES.map((value) => ({ value, label: t(`patients.pregnancy.statuses.${value}`) }))}
            />
            {values.pregnancy_status && (
              <Input
                type="date"
                name="pregnancy_status_on"
                label={t('patients.pregnancy.recorded_on')}
                hint={t('patients.pregnancy.recorded_on_hint')}
                max={localToday()}
                value={values.pregnancy_status_on}
                error={fieldErrors.pregnancy_status_on}
                onChange={handleChange}
              />
            )}
            {values.pregnancy_status === 'pregnant' && (
              <Input
                type="date"
                name="pregnancy_due_on"
                label={t('patients.pregnancy.due_on')}
                min={values.pregnancy_status_on || undefined}
                value={values.pregnancy_due_on}
                error={fieldErrors.pregnancy_due_on}
                onChange={handleChange}
              />
            )}
          </div>
        )}
        {/* MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01): imported notes landed here unseen — now shown as an alert. */}
        <Textarea
          name="medical_notes"
          label={t('add_patient.medical_notes')}
          hint={t('add_patient.medical_notes_hint')}
          rows={3}
          maxLength={5000}
          dir="auto"
          className="mt-ds-5"
          value={values.medical_notes}
          error={fieldErrors.medical_notes}
          onChange={handleChange}
        />
      </div>

      {consent && <ConsentChoices value={consentChoices} onChange={setConsentChoices} readOnly={consent.readOnly} />}

      <div className="flex flex-wrap justify-end gap-ds-3 border-t border-border pt-ds-5">
        {secondaries.map((secondary) => (
          <Button key={secondary.label} variant="secondary" isLoading={loading === secondary.label} disabled={loading !== null} onClick={() => void run(secondary.label, secondary.onSubmit)}>
            {secondary.label}
          </Button>
        ))}
        <Button type="submit" isLoading={loading === 'primary'} disabled={loading !== null}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
