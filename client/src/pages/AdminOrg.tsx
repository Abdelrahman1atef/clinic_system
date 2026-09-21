import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as organizationsApi from '../api/organizations';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Alert';

export default function AdminOrg() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [org, setOrg] = useState<organizationsApi.Organization | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!user?.organization_id) return;
    organizationsApi
      .get(user.organization_id)
      .then(setOrg)
      .catch((err: unknown) => setLoadError(isApiError(err) ? err.message : t('errors.unexpected')));
  }, [user?.organization_id, t]);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setOrg((prev) => (prev ? { ...prev, [name]: value } : prev));
    clearField(name);
    setSuccess(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!org || !user?.organization_id) return;
    reset();
    setSuccess(null);
    setSaving(true);
    try {
      const updated = await organizationsApi.update(user.organization_id, { name: org.name, email: org.email ?? undefined, phone: org.phone ?? undefined });
      setOrg(updated);
      setSuccess(t('organization.saved'));
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  if (loadError && !org) return <div className="p-6"><Alert variant="error">{loadError}</Alert></div>;
  if (!org) return <div className="p-6">{t('common.loading')}</div>;

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6">{t('organization.title')}</h1>

      <div className="bg-white rounded-lg shadow p-6 max-w-2xl">
        <form onSubmit={handleSave} className="space-y-6" noValidate>
          {banner && <Alert variant="error">{banner}</Alert>}
          {success && <Alert variant="success">{success}</Alert>}

          <Input required name="name" label={t('organization.name')} value={org.name || ''} error={fieldErrors.name} onChange={handleChange} />
          <Input type="email" name="email" label={t('organization.email')} value={org.email || ''} error={fieldErrors.email} onChange={handleChange} />
          <Input name="phone" label={t('organization.phone')} value={org.phone || ''} error={fieldErrors.phone} onChange={handleChange} />
          <Button type="submit" isLoading={saving}>{t('common.save')}</Button>
        </form>
      </div>
    </div>
  );
}
