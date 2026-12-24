import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Building2, ImageUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as organizationsApi from '../api/organizations';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { usePermissions } from '../hooks/usePermissions';
import { invalidateOrgLogo, useOrgLogo } from '../layout/logoStore';
import { Alert, Button, Card, FileTrigger, Input, PageHeader, SegmentedControl, Select, Skeleton, Toggle } from '../components/ui';
import { DEFAULT_WEEK_STARTS_ON, WEEK_DAYS, dateLocale } from '../utils/date';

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

/**
 * A text field as the API stores it: trimmed, and blank as `null` - the same rule the server's validator applies, so an untouched `null` and a cleared field are
 * one value and neither is sent when nothing changed.
 */
const asText = (value: string | null | undefined): string | null => (value ?? '').trim() || null;

/** The form's text fields, in the order the API's allow-list names them. */
const TEXT_FIELDS = [
  'name', 'name_ar', 'email', 'license_number', 'phone', 'patient_number_prefix',
  'address', 'address_ar', 'payment_instructions', 'payment_instructions_ar',
] as const;

type OrganizationUpdate = Parameters<typeof organizationsApi.update>[1];

/**
 * What a save sends: only the fields whose value differs from the record the server last returned. The API reads an absent key as "leave unchanged" and a present
 * one as "write this", so a form that re-sent everything would write columns it was never editing - which is how a stale or empty field in the form overwrites the
 * database. The baseline is the latest server record (`saved`), not the values the form was opened with: after a save or a logo upload the baseline moves with it,
 * so a later save compares against what the server holds now rather than what it held when the page loaded.
 */
export const changedFields = (saved: organizationsApi.Organization, form: organizationsApi.Organization): OrganizationUpdate => {
  const patch: Record<string, unknown> = {};
  const put = (key: string, next: unknown, previous: unknown) => {
    if (next !== previous) patch[key] = next;
  };
  for (const key of TEXT_FIELDS) put(key, asText(form[key]), asText(saved[key]));
  put('voice_dictation_enabled', form.voice_dictation_enabled ?? false, saved.voice_dictation_enabled ?? false);
  put('mfa_required_for_all', form.mfa_required_for_all ?? false, saved.mfa_required_for_all ?? false);
  put('services_need_diagnosis', form.services_need_diagnosis ?? false, saved.services_need_diagnosis ?? false);
  put('services_need_record', form.services_need_record ?? false, saved.services_need_record ?? false);
  put('prescription_paper_size', form.prescription_paper_size ?? 'a5', saved.prescription_paper_size ?? 'a5');
  put('week_starts_on', form.week_starts_on ?? DEFAULT_WEEK_STARTS_ON, saved.week_starts_on ?? DEFAULT_WEEK_STARTS_ON);
  return patch as OrganizationUpdate;
};

/** The seven days of the week as the reader's language names them (the clinic picks which one starts its week). */
function weekDayOptions(language: string) {
  const format = new Intl.DateTimeFormat(dateLocale(language), { weekday: 'long', timeZone: 'UTC' });
  // 7 January 2024 is a Sunday, so day number 0 … 6 lands on Sunday … Saturday.
  return WEEK_DAYS.map((day) => ({ value: String(day), label: format.format(new Date(Date.UTC(2024, 0, 7 + day))) }));
}

export default function AdminOrg() {
  const { user, updateUser } = useAuth();
  // #694: whether this installation has a second factor at all. The same read the account's own security card makes.
  const mfaAvailable = user?.capabilities?.mfa !== false;
  const { t, i18n } = useTranslation();
  const [org, setOrg] = useState<organizationsApi.Organization | null>(null);
  /** The record the server last returned: the baseline a save compares against, so it writes only what the owner changed. */
  const [saved, setSaved] = useState<organizationsApi.Organization | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const loaded = (organization: organizationsApi.Organization) => {
    setOrg(organization);
    setSaved(organization);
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
    // Only what the owner changed since the server last answered: a save never writes a column this form was not editing.
    const patch = changedFields(saved ?? org, org);
    if (Object.keys(patch).length === 0) {
      setSuccess(t('organization.saved'));
      return;
    }
    setSaving(true);
    try {
      const updated = await organizationsApi.update(user.organization_id, patch);
      loaded(updated);
      if (user.organization?.id === updated.id) {
        updateUser({
          organization: {
            ...user.organization,
            name: updated.name,
            name_ar: updated.name_ar ?? null,
            address: updated.address ?? null,
            phone: updated.phone ?? null,
            payment_instructions: updated.payment_instructions ?? null,
          },
        });
      }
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

      {org && <LogoCard
        organizationId={org.id}
        hasLogo={!!org.logo_url}
        onUploaded={(updated) => {
          // The upload's response is the server's record: it becomes the baseline, and only the logo changes in the form.
          setSaved(updated);
          setOrg((prev) => (prev ? { ...prev, logo: updated.logo, logo_url: updated.logo_url } : updated));
        }}
      />}

      {org && (
        <Card>
          <form onSubmit={handleSave} className="space-y-ds-5" noValidate>
            {banner && <Alert variant="error">{banner}</Alert>}
            {success && <Alert variant="success">{success}</Alert>}

            <Input required name="name" label={t('organization.name')} value={org.name || ''} error={fieldErrors.name} onChange={handleChange} />
            <Input name="name_ar" dir="rtl" label={t('organization.name_ar')} maxLength={255} value={org.name_ar ?? ''} error={fieldErrors.name_ar} onChange={handleChange} />
            {/* The clinic's own details on the invoice's foot: optional, and a blank field prints nothing. */}
            <Input name="address" label={t('organization.address')} maxLength={255} hint={t('organization.address_hint')} value={org.address ?? ''} error={fieldErrors.address} onChange={handleChange} />
            {/* #466: the same line in Arabic; a document prints the one in its own language, falling back to the other. */}
            <Input name="address_ar" dir="rtl" label={t('organization.address_ar')} maxLength={255} hint={t('organization.address_ar_hint')} value={org.address_ar ?? ''} error={fieldErrors.address_ar} onChange={handleChange} />
            <Input type="email" dir="ltr" name="email" label={t('organization.email')} value={org.email || ''} error={fieldErrors.email} onChange={handleChange} />
            <Input dir="ltr" name="phone" label={t('organization.phone')} value={org.phone || ''} error={fieldErrors.phone} onChange={handleChange} />
            <Input name="payment_instructions" label={t('organization.payment_instructions')} maxLength={255} hint={t('organization.payment_instructions_hint')} value={org.payment_instructions ?? ''} error={fieldErrors.payment_instructions} onChange={handleChange} />
            <Input name="payment_instructions_ar" dir="rtl" label={t('organization.payment_instructions_ar')} maxLength={255} hint={t('organization.payment_instructions_ar_hint')} value={org.payment_instructions_ar ?? ''} error={fieldErrors.payment_instructions_ar} onChange={handleChange} />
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
            {/* Owner decision 2026-12-22: the calendar's week view and a weekly report start on this day. */}
            <Select
              name="week_starts_on"
              label={t('organization.week_starts_on')}
              hint={t('organization.week_starts_on_hint')}
              value={String(org.week_starts_on ?? DEFAULT_WEEK_STARTS_ON)}
              options={weekDayOptions(i18n.language)}
              onChange={(e) => {
                setOrg((prev) => (prev ? { ...prev, week_starts_on: Number(e.target.value) } : prev));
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
            {/* v1.63.10 (MVP §5, §9 rule 31): no service before the consultation is recorded - off by default, the Owner's choice. */}
            <div className="flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface-subtle p-ds-4">
              <div>
                <p className="text-md font-medium text-text">{t('organization.services_need_record')}</p>
                <p className="text-sm text-text-secondary">{t('organization.services_need_record_hint')}</p>
              </div>
              <Toggle
                name="services_need_record"
                aria-label={t('organization.services_need_record')}
                checked={!!org.services_need_record}
                onChange={(next) => {
                  setOrg((prev) => (prev ? { ...prev, services_need_record: next } : prev));
                  setSuccess(null);
                }}
              />
            </div>
            {/* #694: the second factor is off on every profile, so this setting stores a value and changes nothing. It stays visible and disabled, with a
                line that says so - hiding it would leave a setting an owner once turned on with no trace, and the wording it used to carry ("every staff
                member must set up an authenticator; Owners and Admins always need one") would have been a promise the product does not keep. */}
            <div className="flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface-subtle p-ds-4">
              <div>
                <p className="text-md font-medium text-text">{t('mfa.require_all')}</p>
                <p className="text-sm text-text-secondary">{mfaAvailable ? t('mfa.require_all_hint') : t('mfa.require_all_off_hint')}</p>
              </div>
              <Toggle
                name="mfa_required_for_all"
                aria-label={t('mfa.require_all')}
                checked={!!org.mfa_required_for_all}
                disabled={!mfaAvailable}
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
