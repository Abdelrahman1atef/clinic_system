import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Building2, ImageUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as organizationsApi from '../api/organizations';
import { ApiError, isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { usePermissions } from '../hooks/usePermissions';
import { invalidateOrgLogo, useOrgLogo } from '../layout/logoStore';
import { Alert, Button, Card, FileTrigger, Input, PageHeader, SegmentedControl, Skeleton, Toggle } from '../components/ui';

/** MVP v1.16 §5: the follow-up window of an organisation that never set one. */
const DEFAULT_WINDOW_DAYS = 14;

/**
 * 021 US17 (FR-112, MVP v1.16 §5): the organisation's logo — shown here and in every member's top bar; uploaded by
 * Organization Write (the Owner) as JPEG or PNG of at most 2 MB. The file is checked here first and by the server.
 */
function LogoCard({ organizationId, hasLogo, onUploaded }: { organizationId: string; hasLogo: boolean; onUploaded: (org: organizationsApi.Organization) => void }) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const url = useOrgLogo(organizationId);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const upload = async ([file]: File[]) => {
    setSaved(false);
    setError(null);
    if (!(organizationsApi.LOGO_TYPES as readonly string[]).includes(file.type)) return setError(t('organization.logo_invalid_type'));
    if (file.size > organizationsApi.LOGO_MAX_BYTES) return setError(t('organization.logo_too_large'));
    setUploading(true);
    try {
      const updated = await organizationsApi.uploadLogo(organizationId, file);
      invalidateOrgLogo(organizationId);
      onUploaded(updated);
      setSaved(true);
    } catch (err) {
      setError(isApiError(err) ? err.fieldErrors.file ?? err.message : t('errors.unexpected'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Card title={t('organization.logo')} className="mb-ds-5">
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {saved && <Alert variant="success">{t('organization.logo_saved')}</Alert>}
        <div className="flex flex-wrap items-center gap-ds-4">
          <div className="flex h-20 min-w-[160px] items-center justify-center rounded-md border border-border bg-surface-subtle p-ds-2">
            {url ? (
              <img src={url} alt={t('organization.logo')} className="max-h-16 max-w-[200px] object-contain" />
            ) : (
              <Building2 className="h-8 w-8 text-text-faint" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-ds-2">
            {!hasLogo && <p className="text-md text-text">{t('organization.logo_none')}</p>}
            <p className="text-sm text-text-secondary">{t('organization.logo_hint')}</p>
            {can('organization', 'write') && (
              <FileTrigger name="organization_logo" accept={organizationsApi.LOGO_TYPES.join(',')} disabled={uploading} onFiles={(files) => void upload(files)}>
                <ImageUp className="h-4 w-4" aria-hidden="true" />
                {hasLogo ? t('organization.logo_replace') : t('organization.logo_upload')}
              </FileTrigger>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function AdminOrg() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [org, setOrg] = useState<organizationsApi.Organization | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  // 021 US20 (FR-122): the follow-up window as typed — checked to be a whole number of days, 1–365, before sending.
  const [windowDays, setWindowDays] = useState('');
  // 052 (MVP v1.50 §5, §9 rule 23): the free follow-ups in the window as typed — empty = no limit, else a whole number 1–20.
  const [freeFollowUps, setFreeFollowUps] = useState('');
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const loaded = (organization: organizationsApi.Organization) => {
    setOrg(organization);
    setWindowDays(String(organization.follow_up_window_days ?? DEFAULT_WINDOW_DAYS));
    setFreeFollowUps(organization.free_follow_ups == null ? '' : String(organization.free_follow_ups));
  };

  useEffect(() => {
    if (!user?.organization_id) return;
    organizationsApi
      .get(user.organization_id)
      .then(loaded)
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
    const days = Number(windowDays);
    const { min, max } = organizationsApi.FOLLOW_UP_WINDOW_DAYS;
    if (!/^\d+$/.test(windowDays.trim()) || days < min || days > max) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { follow_up_window_days: t('organization.follow_up_window_invalid') }));
      return;
    }
    const allowanceText = freeFollowUps.trim();
    const allowance = allowanceText === '' ? null : Number(allowanceText);
    const limits = organizationsApi.FREE_FOLLOW_UPS;
    if (allowance !== null && (!/^\d+$/.test(allowanceText) || allowance < limits.min || allowance > limits.max)) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { free_follow_ups: t('organization.free_follow_ups_invalid') }));
      return;
    }
    setSaving(true);
    try {
      const updated = await organizationsApi.update(user.organization_id, {
        name: org.name,
        email: org.email ?? undefined,
        phone: org.phone ?? undefined,
        patient_number_prefix: org.patient_number_prefix ?? undefined,
        follow_up_window_days: days,
        free_follow_ups: allowance,
        voice_dictation_enabled: org.voice_dictation_enabled ?? false,
        mfa_required_for_all: org.mfa_required_for_all ?? false,
        services_need_diagnosis: org.services_need_diagnosis ?? false,
        // 053 (MVP v1.51 §5, §28 RX15): the clinic's licence on the prescription letterhead, and its paper.
        license_number: org.license_number?.trim() || null,
        prescription_paper_size: org.prescription_paper_size ?? 'a5',
      });
      loaded(updated);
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

      {org && <LogoCard organizationId={org.id} hasLogo={!!org.logo_url} onUploaded={(updated) => setOrg((prev) => (prev ? { ...prev, logo: updated.logo, logo_url: updated.logo_url } : updated))} />}

      {org && (
        <Card>
          <form onSubmit={handleSave} className="space-y-ds-5" noValidate>
            {banner && <Alert variant="error">{banner}</Alert>}
            {success && <Alert variant="success">{success}</Alert>}

            <Input required name="name" label={t('organization.name')} value={org.name || ''} error={fieldErrors.name} onChange={handleChange} />
            <Input type="email" dir="ltr" name="email" label={t('organization.email')} value={org.email || ''} error={fieldErrors.email} onChange={handleChange} />
            <Input dir="ltr" name="phone" label={t('organization.phone')} value={org.phone || ''} error={fieldErrors.phone} onChange={handleChange} />
            {/* 053 (MVP v1.51 §5, §28 RX15): printed on the prescription letterhead. */}
            <Input
              dir="ltr"
              name="license_number"
              maxLength={50}
              label={t('organization.license_number')}
              hint={t('organization.license_number_hint')}
              value={org.license_number || ''}
              error={fieldErrors.license_number}
              onChange={handleChange}
            />
            <SegmentedControl<'a5' | 'a4'>
              name="prescription_paper_size"
              label={t('organization.prescription_paper_size')}
              hint={t('organization.prescription_paper_size_hint')}
              value={org.prescription_paper_size ?? 'a5'}
              options={organizationsApi.PRESCRIPTION_PAPER_SIZES.map((size) => ({ value: size, label: t(`organization.paper.${size}`) }))}
              onChange={(size) => {
                if (!size) return;
                setOrg((prev) => (prev ? { ...prev, prescription_paper_size: size } : prev));
                setSuccess(null);
              }}
            />
            <Input
              dir="ltr"
              name="patient_number_prefix"
              label={t('organization.patient_number_prefix')}
              hint={t('organization.patient_number_prefix_hint')}
              value={org.patient_number_prefix || ''}
              error={fieldErrors.patient_number_prefix}
              onChange={handleChange}
            />
            <Input
              type="number"
              dir="ltr"
              inputMode="numeric"
              name="follow_up_window_days"
              min={organizationsApi.FOLLOW_UP_WINDOW_DAYS.min}
              max={organizationsApi.FOLLOW_UP_WINDOW_DAYS.max}
              step={1}
              label={t('organization.follow_up_window_days')}
              hint={t('organization.follow_up_window_hint')}
              value={windowDays}
              error={fieldErrors.follow_up_window_days}
              onChange={(e) => {
                setWindowDays(e.target.value);
                clearField('follow_up_window_days');
                setSuccess(null);
              }}
            />
            {/* 052 (MVP v1.50 §5, §9 rule 23): after this many review visits (no service done) the next visit is a new consultation. */}
            <Input
              type="number"
              dir="ltr"
              inputMode="numeric"
              name="free_follow_ups"
              min={organizationsApi.FREE_FOLLOW_UPS.min}
              max={organizationsApi.FREE_FOLLOW_UPS.max}
              step={1}
              label={t('organization.free_follow_ups')}
              hint={t('organization.free_follow_ups_hint')}
              placeholder={t('organization.free_follow_ups_none')}
              value={freeFollowUps}
              error={fieldErrors.free_follow_ups}
              onChange={(e) => {
                setFreeFollowUps(e.target.value);
                clearField('free_follow_ups');
                setSuccess(null);
              }}
            />
            <div className="flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface-subtle p-ds-4">
              <div>
                <p className="text-md font-medium text-text">{t('organization.voice_dictation_enabled')}</p>
                <p className="text-sm text-text-secondary">{t('organization.voice_dictation_hint')}</p>
              </div>
              <Toggle
                name="voice_dictation_enabled"
                aria-label={t('organization.voice_dictation_enabled')}
                checked={!!org.voice_dictation_enabled}
                onChange={(next) => {
                  setOrg((prev) => (prev ? { ...prev, voice_dictation_enabled: next } : prev));
                  setSuccess(null);
                }}
              />
            </div>
            {/* 051 (MVP v1.49 §5, §9 rule 26): every new service names the diagnosis it treats — off by default. */}
            <div className="flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface-subtle p-ds-4">
              <div>
                <p className="text-md font-medium text-text">{t('organization.services_need_diagnosis')}</p>
                <p className="text-sm text-text-secondary">{t('organization.services_need_diagnosis_hint')}</p>
              </div>
              <Toggle
                name="services_need_diagnosis"
                aria-label={t('organization.services_need_diagnosis')}
                checked={!!org.services_need_diagnosis}
                onChange={(next) => {
                  setOrg((prev) => (prev ? { ...prev, services_need_diagnosis: next } : prev));
                  setSuccess(null);
                }}
              />
            </div>
            <div className="flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface-subtle p-ds-4">
              <div>
                <p className="text-md font-medium text-text">{t('mfa.require_all')}</p>
                <p className="text-sm text-text-secondary">{t('mfa.require_all_hint')}</p>
              </div>
              <Toggle
                name="mfa_required_for_all"
                aria-label={t('mfa.require_all')}
                checked={!!org.mfa_required_for_all}
                onChange={(next) => {
                  setOrg((prev) => (prev ? { ...prev, mfa_required_for_all: next } : prev));
                  setSuccess(null);
                }}
              />
            </div>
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
