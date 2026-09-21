import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as patientsApi from '../api/patients';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Alert';

type Gender = 'male' | 'female' | 'other';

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
  });
  const [loading, setLoading] = useState(false);

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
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
      });
      navigate(`/patients/${patient.id}`);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{t('add_patient.title')}</h1>
        <Button variant="secondary" onClick={() => navigate(-1)}>{t('common.cancel')}</Button>
      </div>

      <div className="bg-white rounded-lg shadow p-6">
        <form onSubmit={handleSubmit} className="space-y-6" noValidate>
          {banner && <Alert variant="error">{banner}</Alert>}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Input required label={t('add_patient.first_name')} name="first_name" value={formData.first_name} error={fieldErrors.first_name} onChange={handleChange} />
            <Input required label={t('add_patient.last_name')} name="last_name" value={formData.last_name} error={fieldErrors.last_name} onChange={handleChange} />
            <Input required type="tel" label={t('add_patient.phone')} name="phone" value={formData.phone} error={fieldErrors.phone} onChange={handleChange} />
            <Input type="email" label={t('add_patient.email')} name="email" value={formData.email} error={fieldErrors.email} onChange={handleChange} />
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

          <div className="flex justify-end pt-4">
            <Button type="submit" isLoading={loading}>{t('add_patient.submit')}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
