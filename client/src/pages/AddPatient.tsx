import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as patientsApi from '../api/patients';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { Alert, Button, Card, Input, PageHeader, Select, Textarea } from '../components/ui';

type Gender = 'male' | 'female' | 'other';

const DUPLICATE_DEBOUNCE_MS = 500;

const splitList = (value: string) =>
  value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

export default function AddPatient() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [formData, setFormData] = useState({
    first_name: '',
    last_name: '',
    phone: '',
    email: '',
    date_of_birth: '',
    gender: 'male' as Gender,
    emergency_contact_name: '',
    emergency_contact_phone: '',
    allergies: '',
    chronic_conditions: '',
    current_medications: '',
    tags: '',
  });
  const [loading, setLoading] = useState(false);
  const [duplicates, setDuplicates] = useState<patientsApi.DuplicateMatch[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const checkDuplicates = useCallback((phone: string, first_name: string, last_name: string) => {
    if (!phone.trim() || !first_name.trim() || !last_name.trim()) {
      setDuplicates([]);
      return;
    }
    patientsApi
      .duplicates({ phone, first_name, last_name })
      .then(setDuplicates)
      .catch(() => setDuplicates([]));
  }, []);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  const scheduleDuplicateCheck = (next: typeof formData) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => checkDuplicates(next.phone, next.first_name, next.last_name), DUPLICATE_DEBOUNCE_MS);
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => {
      const next = { ...prev, [name]: value };
      if (name === 'phone' || name === 'first_name' || name === 'last_name') scheduleDuplicateCheck(next);
      return next;
    });
    clearField(name);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      const patient = await patientsApi.create({
        first_name: formData.first_name,
        last_name: formData.last_name,
        phone: formData.phone,
        gender: formData.gender,
        email: formData.email || undefined,
        date_of_birth: formData.date_of_birth ? new Date(formData.date_of_birth).toISOString() : undefined,
        branch_id: user?.branch_id ?? '',
        emergency_contact_name: formData.emergency_contact_name || undefined,
        emergency_contact_phone: formData.emergency_contact_phone || undefined,
        allergies: splitList(formData.allergies),
        chronic_conditions: splitList(formData.chronic_conditions),
        current_medications: splitList(formData.current_medications),
        tags: splitList(formData.tags),
      });
      navigate(`/patients/${patient.id}`);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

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
        <form onSubmit={handleSubmit} className="space-y-ds-6" noValidate>
          {banner && <Alert variant="error">{banner}</Alert>}

          {duplicates.length > 0 && (
            <Alert variant="warning">
              <p className="mb-ds-1 font-semibold">{t('add_patient.duplicate_warning')}</p>
              <ul className="list-inside list-disc">
                {duplicates.map((d) => (
                  <li key={d.id}>
                    <Link to={`/patients/${d.id}`} target="_blank" rel="noreferrer" className="underline">
                      {d.first_name} {d.last_name} — {d.patient_number}
                    </Link>{' '}
                    <span dir="ltr">({d.phone})</span>
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
            <Input required label={t('add_patient.first_name')} name="first_name" value={formData.first_name} error={fieldErrors.first_name} onChange={handleChange} />
            <Input required label={t('add_patient.last_name')} name="last_name" value={formData.last_name} error={fieldErrors.last_name} onChange={handleChange} />
            <Input required type="tel" dir="ltr" label={t('add_patient.phone')} name="phone" value={formData.phone} error={fieldErrors.phone} onChange={handleChange} />
            <Input type="email" dir="ltr" label={t('add_patient.email')} name="email" value={formData.email} error={fieldErrors.email} onChange={handleChange} />
            <Input type="date" label={t('add_patient.dob')} name="date_of_birth" value={formData.date_of_birth} error={fieldErrors.date_of_birth} onChange={handleChange} />
            <Select
              label={t('add_patient.gender')}
              name="gender"
              value={formData.gender}
              error={fieldErrors.gender}
              onChange={handleChange}
              options={[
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
                value={formData.emergency_contact_name}
                error={fieldErrors.emergency_contact_name}
                onChange={handleChange}
              />
              <Input
                dir="ltr"
                label={t('add_patient.emergency_contact_phone')}
                name="emergency_contact_phone"
                value={formData.emergency_contact_phone}
                error={fieldErrors.emergency_contact_phone}
                onChange={handleChange}
              />
            </div>
          </div>

          <div className="border-t border-border pt-ds-5">
            <h3 className="mb-ds-4 text-md font-semibold text-text">{t('add_patient.medical_info')}</h3>
            <div className="grid grid-cols-1 gap-ds-5 md:grid-cols-2">
              <Textarea
                label={t('add_patient.allergies')}
                hint={t('add_patient.list_hint')}
                name="allergies"
                value={formData.allergies}
                error={fieldErrors.allergies}
                onChange={handleChange}
                rows={2}
              />
              <Textarea
                label={t('add_patient.chronic_conditions')}
                hint={t('add_patient.list_hint')}
                name="chronic_conditions"
                value={formData.chronic_conditions}
                error={fieldErrors.chronic_conditions}
                onChange={handleChange}
                rows={2}
              />
              <Textarea
                label={t('add_patient.current_medications')}
                hint={t('add_patient.list_hint')}
                name="current_medications"
                value={formData.current_medications}
                error={fieldErrors.current_medications}
                onChange={handleChange}
                rows={2}
              />
              <Textarea
                label={t('add_patient.tags')}
                hint={t('add_patient.list_hint')}
                name="tags"
                value={formData.tags}
                error={fieldErrors.tags}
                onChange={handleChange}
                rows={2}
              />
            </div>
          </div>

          <div className="flex justify-end border-t border-border pt-ds-5">
            <Button type="submit" isLoading={loading}>
              {t('add_patient.submit')}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
