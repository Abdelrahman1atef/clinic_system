import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Copy, RefreshCw } from 'lucide-react';
import { Alert, Button, Card, Checkbox, Input, Modal, PageHeader, SegmentedControl, Select, Toggle, useToast } from '@clinic/ui';
import * as plansApi from '../api/plans';
import type { Plan } from '../api/plans';
import * as tenantsApi from '../api/tenants';
import type { CreateTenantInput, TenantType } from '../api/tenants';
import type { LeadDetail } from '../api/leads';
import { useFieldErrors } from '../hooks/useFieldErrors';

const TYPES: TenantType[] = ['dental_clinic', 'clinic', 'medical_center', 'hospital', 'group'];
const TIME_ZONES = ['Asia/Riyadh', 'Asia/Dubai', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain', 'Asia/Muscat', 'Africa/Cairo', 'Asia/Amman'];
const COUNTRIES = ['SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'EG', 'JO'];
const CURRENCIES = ['SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'EGP', 'JOD'];

/** The address name pre-filled from the English name: lowercase letters, digits and dashes, 3–40 characters. */
export const slugify = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');

/** Letters and digits that cannot be misread when the password is read out or typed (no 0/O, 1/l/I). */
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * v1.39 §25 rule P61: a first-time password — three groups of four from the browser's secure random source, always with an
 * upper-case letter, a lower-case letter and a digit (§6 rule 7).
 */
export const generateTemporaryPassword = (random: (n: number) => Uint32Array = (n) => crypto.getRandomValues(new Uint32Array(n))): string => {
  for (;;) {
    const chars = Array.from(random(12), (value) => PASSWORD_ALPHABET[value % PASSWORD_ALPHABET.length]);
    const password = [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((group) => group.join('')).join('-');
    if (/[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password)) return password;
  }
};

/**
 * Create a clinic (contracts/ui.md, MVP v1.22 §25 P15): one form — clinic, first branch, Owner. The address name follows
 * the English name until it is edited by hand. The Owner gets a set-password link by e-mail — or (owner 2026-10-24, v1.39 §25
 * rule P61) a first-time password the operator hands over, shown once more after creation; the Owner must choose their own at
 * the first sign-in (§6 rule 34). A fresh
 * authenticator code is asked for over the form when the API needs one; success opens the new clinic's page.
 */
export default function TenantCreate() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  // 028 US12 (FR-057): *Create clinic* on a lead opens this form with the lead's details filled in.
  const lead = (useLocation().state as { lead?: LeadDetail } | null)?.lead ?? null;
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [busy, setBusy] = useState(false);
  const [slugEdited, setSlugEdited] = useState(false);
  // 028: start as a trial, and optionally on an explicit plan (empty = the server's default: Clinic for a trial).
  const [trial, setTrial] = useState(false);
  const [planId, setPlanId] = useState('');
  const [plans, setPlans] = useState<Plan[]>([]);
  // v1.39 §25 rule P61: how the Owner signs in the first time — the e-mailed link (default) or a first-time password.
  const [firstSignIn, setFirstSignIn] = useState<'link' | 'temporary'>('link');
  const [temporaryPassword, setTemporaryPassword] = useState(() => generateTemporaryPassword());
  const [handover, setHandover] = useState<{ tenantId: string; email: string; password: string } | null>(null);
  // 049 (MVP v1.47 §5 SR8, §25 P15): the Owner who also treats patients is created a provider (a solo doctor books at once).
  const [ownerIsProvider, setOwnerIsProvider] = useState(false);
  useEffect(() => {
    plansApi
      .list('active')
      .then(setPlans)
      .catch(() => setPlans([]));
  }, []);
  const [first, ...rest] = (lead?.name ?? '').trim().split(/\s+/);
  const [v, setV] = useState({
    name: lead?.clinic_name ?? '', name_ar: '', slug: lead?.clinic_name ? slugify(lead.clinic_name) : '', type: 'dental_clinic',
    country: lead?.country && COUNTRIES.includes(lead.country) ? lead.country : 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: lead?.language === 'en' ? 'en' : 'ar',
    branch_name: 'Main', branch_code: 'MAIN', first_name: first ?? '', last_name: rest.join(' '), email: lead?.email ?? '',
  });
  const set = (field: keyof typeof v, value: string) => {
    setV((current) => ({ ...current, [field]: value, ...(field === 'name' && !slugEdited ? { slug: slugify(value) } : {}) }));
    clearField(field === 'name' ? 'organization.name' : field);
  };
  const field = (name: keyof typeof v, label: string, extra: Record<string, unknown> = {}, errorKey = name as string) => (
    <Input name={name} label={t(label)} value={v[name]} error={fieldErrors[errorKey]} onChange={(e) => set(name, e.target.value)} {...extra} />
  );
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ variant: 'success', message: t('tenant_create.copied') });
    } catch {
      toast.show({ variant: 'error', message: t('tenant_create.copy_failed') });
    }
  };
  const options = (values: string[], key: string) => values.map((value) => ({ value, label: t(`${key}.${value}`, { defaultValue: value }) }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setBusy(true);
    const input: CreateTenantInput = {
      organization: { name: v.name, name_ar: v.name_ar || null, slug: v.slug, type: v.type as TenantType, country: v.country, currency: v.currency, timezone: v.timezone, locale: v.locale as 'ar' | 'en' },
      branch: { name: v.branch_name, code: v.branch_code, country: v.country },
      owner: {
        first_name: v.first_name,
        last_name: v.last_name,
        email: v.email,
        ...(firstSignIn === 'temporary' ? { temporary_password: temporaryPassword } : {}),
        ...(ownerIsProvider ? { is_provider: true } : {}),
      },
      ...(trial ? { trial: true } : {}),
      ...(planId ? { plan_id: planId } : {}),
      ...(lead ? { lead_id: lead.id } : {}),
    };
    try {
      const created = await tenantsApi.create(input);
      toast.show({ variant: 'success', message: t('tenant_create.done') });
      // The first-time password is shown once more before the clinic's page — never again after that.
      if (created.owner.first_sign_in === 'temporary_password') setHandover({ tenantId: created.tenant.id, email: created.owner.email, password: temporaryPassword });
      else navigate(`/tenants/${created.tenant.id}`);
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Link to="/tenants" className="mb-ds-3 inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
        {t('tenant.back')}
      </Link>
      <PageHeader title={t('tenant_create.title')} subtitle={t('tenant_create.subtitle')} />
      <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-ds-5">
        {banner && <Alert variant="error">{banner}</Alert>}
        {lead && <Alert variant="info"><span data-testid="from-lead">{t('tenant_create.from_lead', { name: lead.name || lead.clinic_name || lead.email || '' })}</span></Alert>}
        <Card title={t('tenant_create.clinic')}>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            {field('name', 'tenant_create.name', { required: true }, 'organization.name')}
            {field('name_ar', 'tenant_create.name_ar', { dir: 'rtl' }, 'organization.name_ar')}
            <Input
              name="slug"
              required
              dir="ltr"
              label={t('tenant_create.slug')}
              hint={t('tenant_create.slug_hint')}
              value={v.slug}
              error={fieldErrors['organization.slug']}
              onChange={(e) => {
                setSlugEdited(true);
                set('slug', e.target.value.toLowerCase());
              }}
            />
            <Select name="type" label={t('tenants.type')} value={v.type} options={options(TYPES, 'types')} onChange={(e) => set('type', e.target.value)} />
            <Select name="country" label={t('tenants.country')} value={v.country} options={COUNTRIES.map((c) => ({ value: c, label: c }))} onChange={(e) => set('country', e.target.value)} />
            <Select name="currency" label={t('tenant_create.currency')} value={v.currency} options={CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(e) => set('currency', e.target.value)} />
            <Select name="timezone" label={t('tenant_create.timezone')} value={v.timezone} options={TIME_ZONES.map((z) => ({ value: z, label: z }))} onChange={(e) => set('timezone', e.target.value)} />
            <Select
              name="locale"
              label={t('tenant_create.locale')}
              value={v.locale}
              options={[{ value: 'ar', label: t('tenant_create.locales.ar') }, { value: 'en', label: t('tenant_create.locales.en') }]}
              onChange={(e) => set('locale', e.target.value)}
            />
          </div>
        </Card>
        <Card title={t('tenant_create.plan_card')}>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            <div className="flex flex-col gap-ds-1">
              <Toggle name="trial" label={t('tenant_create.trial')} checked={trial} onChange={setTrial} />
              <p className="text-sm text-text-secondary">{t('tenant_create.trial_hint')}</p>
            </div>
            <Select
              name="plan_id"
              label={t('tenant_create.plan')}
              value={planId}
              options={[{ value: '', label: t(trial ? 'tenant_create.plan_default_trial' : 'tenant_create.plan_default') }, ...plans.map((p) => ({ value: p.id, label: i18n.language === 'ar' ? p.name_ar : p.name }))]}
              onChange={(e) => setPlanId(e.target.value)}
            />
          </div>
        </Card>
        <Card title={t('tenant_create.branch')}>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            {field('branch_name', 'tenant_create.branch_name', { required: true }, 'branch.name')}
            {field('branch_code', 'tenant_create.branch_code', { required: true, dir: 'ltr' }, 'branch.code')}
          </div>
        </Card>
        <Card title={t('tenant_create.owner')}>
          <p className="mb-ds-4 text-md text-text-secondary">{t('tenant_create.owner_explain')}</p>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            {field('first_name', 'tenant_create.first_name', { required: true }, 'owner.first_name')}
            {field('last_name', 'tenant_create.last_name', { required: true }, 'owner.last_name')}
            {field('email', 'tenant_create.email', { required: true, type: 'email', dir: 'ltr' }, 'owner.email')}
          </div>
          <div className="mt-ds-4">
            <Checkbox
              name="owner_is_provider"
              label={t('tenant_create.owner_is_provider')}
              hint={t('tenant_create.owner_is_provider_hint')}
              checked={ownerIsProvider}
              onChange={(e) => setOwnerIsProvider(e.target.checked)}
            />
          </div>
          <div className="mt-ds-4 flex flex-col gap-ds-3">
            <SegmentedControl
              name="first_sign_in"
              label={t('tenant_create.first_sign_in')}
              value={firstSignIn}
              options={[
                { value: 'link', label: t('tenant_create.first_sign_in_link') },
                { value: 'temporary', label: t('tenant_create.first_sign_in_temporary') },
              ]}
              onChange={(value) => value && setFirstSignIn(value)}
            />
            {firstSignIn === 'temporary' && (
              <div className="flex flex-col gap-ds-1">
                <div className="flex flex-wrap items-end gap-ds-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      name="temporary_password"
                      label={t('tenant_create.temporary_password')}
                      dir="ltr"
                      autoComplete="off"
                      spellCheck={false}
                      required
                      value={temporaryPassword}
                      error={fieldErrors['owner.temporary_password']}
                      onChange={(e) => {
                        setTemporaryPassword(e.target.value);
                        clearField('owner.temporary_password');
                      }}
                    />
                  </div>
                  <Button type="button" variant="secondary" onClick={() => setTemporaryPassword(generateTemporaryPassword())}>
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    {t('tenant_create.generate')}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => void copy(temporaryPassword)}>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    {t('tenant_create.copy')}
                  </Button>
                </div>
                <p className="text-sm text-text-secondary">{t('tenant_create.temporary_password_hint')}</p>
              </div>
            )}
          </div>
        </Card>
        <div className="flex gap-ds-3">
          <Button type="submit" isLoading={busy}>{t('tenant_create.submit')}</Button>
          <Button type="button" variant="secondary" onClick={() => navigate('/tenants')}>{t('common.cancel')}</Button>
        </div>
      </form>

      {handover && (
        <Modal
          open
          onClose={() => navigate(`/tenants/${handover.tenantId}`)}
          title={t('tenant_create.handover_title')}
          size="sm"
          footer={<Button onClick={() => navigate(`/tenants/${handover.tenantId}`)}>{t('tenant_create.open_clinic')}</Button>}
        >
          <div className="flex flex-col gap-ds-3">
            <p className="text-md text-text">{t('tenant_create.handover_body', { email: handover.email })}</p>
            <div className="flex flex-wrap items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2">
              <code dir="ltr" className="flex-1 text-md font-semibold text-text" data-testid="temporary-password">{handover.password}</code>
              <Button type="button" variant="secondary" size="sm" onClick={() => void copy(handover.password)}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                {t('tenant_create.copy')}
              </Button>
            </div>
            <Alert variant="warning">{t('tenant_create.handover_warning')}</Alert>
          </div>
        </Modal>
      )}
    </>
  );
}
