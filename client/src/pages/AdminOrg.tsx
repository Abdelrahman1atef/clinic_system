import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Building2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as organizationsApi from '../api/organizations';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { Alert, Button, Card, Input, PageHeader, Skeleton } from '../components/ui';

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
      const updated = await organizationsApi.update(user.organization_id, {
        name: org.name,
        email: org.email ?? undefined,
        phone: org.phone ?? undefined,
        patient_number_prefix: org.patient_number_prefix ?? undefined,
      });
      setOrg(updated);
      setSuccess(t('organization.saved'));
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t('organization.title')} icon={<Building2 />} />

      {loadError && !org && <Alert variant="error">{loadError}</Alert>}
      {!org && !loadError && (
        <Card>
          <span className="sr-only">{t('common.loading')}</span>
          <div className="space-y-ds-4" aria-hidden="true">
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        </Card>
      )}

      {org && (
        <Card>
          <form onSubmit={handleSave} className="space-y-ds-5" noValidate>
            {banner && <Alert variant="error">{banner}</Alert>}
            {success && <Alert variant="success">{success}</Alert>}

            <Input required name="name" label={t('organization.name')} value={org.name || ''} error={fieldErrors.name} onChange={handleChange} />
            <Input type="email" dir="ltr" name="email" label={t('organization.email')} value={org.email || ''} error={fieldErrors.email} onChange={handleChange} />
            <Input dir="ltr" name="phone" label={t('organization.phone')} value={org.phone || ''} error={fieldErrors.phone} onChange={handleChange} />
            <Input
              dir="ltr"
              name="patient_number_prefix"
              label={t('organization.patient_number_prefix')}
              hint={t('organization.patient_number_prefix_hint')}
              value={org.patient_number_prefix || ''}
              error={fieldErrors.patient_number_prefix}
              onChange={handleChange}
            />
            <div className="flex justify-end border-t border-border pt-ds-5">
              <Button type="submit" isLoading={saving}>
                {t('common.save')}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
