import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Select, Textarea } from '../ui';
import type { PatientFormValues } from './form-values';

export interface PatientFormProps {
  initialValues: PatientFormValues;
  submitLabel: string;
  /** Throws the ApiError on refusal — the form shows it on the fields and in the banner. */
  onSubmit: (values: PatientFormValues) => Promise<void>;
  /** Called on every change (registration uses it for the duplicate check). */
  onValuesChange?: (values: PatientFormValues, changedField: string) => void;
  /** Rendered under the error banner (e.g. the duplicate warning). */
  notice?: ReactNode;
}

/** The patient registration form, shared by *Add patient* and *Edit patient* (013 B008-2, research R12). */
export default function PatientForm({ initialValues, submitLabel, onSubmit, onValuesChange, notice }: PatientFormProps) {
  const { t } = useTranslation();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [values, setValues] = useState<PatientFormValues>(initialValues);
  const [loading, setLoading] = useState(false);

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setValues((prev) => {
      const next = { ...prev, [name]: value };
      onValuesChange?.(next, name);
      return next;
    });
    clearField(name);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      await onSubmit(values);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-ds-6" noValidate>
      {banner && <Alert variant="error">{banner}</Alert>}
      {notice}

      <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
        <Input required label={t('add_patient.first_name')} name="first_name" value={values.first_name} error={fieldErrors.first_name} onChange={handleChange} />
        <Input required label={t('add_patient.last_name')} name="last_name" value={values.last_name} error={fieldErrors.last_name} onChange={handleChange} />
        <Input required type="tel" dir="ltr" label={t('add_patient.phone')} name="phone" value={values.phone} error={fieldErrors.phone} onChange={handleChange} />
        <Input type="email" dir="ltr" label={t('add_patient.email')} name="email" value={values.email} error={fieldErrors.email} onChange={handleChange} />
        <Input type="date" label={t('add_patient.dob')} name="date_of_birth" value={values.date_of_birth} error={fieldErrors.date_of_birth} onChange={handleChange} />
        <Select
          label={t('add_patient.gender')}
          name="gender"
          value={values.gender}
          error={fieldErrors.gender}
          onChange={handleChange}
          options={[
            { value: '', label: t('add_patient.gender_unspecified') },
            { value: 'male', label: t('add_patient.male') },
            { value: 'female', label: t('add_patient.female') },
            { value: 'other', label: t('add_patient.other') },
          ]}
        />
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
          {(['allergies', 'chronic_conditions', 'current_medications', 'tags'] as const).map((field) => (
            <Textarea
              key={field}
              label={t(`add_patient.${field}`)}
              hint={t('add_patient.list_hint')}
              name={field}
              value={values[field]}
              error={fieldErrors[field]}
              onChange={handleChange}
              rows={2}
            />
          ))}
        </div>
      </div>

      <div className="flex justify-end border-t border-border pt-ds-5">
        <Button type="submit" isLoading={loading}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
