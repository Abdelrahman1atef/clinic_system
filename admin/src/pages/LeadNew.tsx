import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { Alert, Button, Card, Input, PageHeader, Select, Toggle, useToast } from '@clinic/ui';
import * as leadsApi from '../api/leads';
import * as registryApi from '../api/registry';
import { LAWFUL_BASES, type LawfulBasis, type LeadMatch, type LeadSource, type NewLeadInput } from '../api/leads';
import type { Specialty } from '../api/registry';
import { useFieldErrors } from '../hooks/useFieldErrors';
import LeadStatusBadge from '../components/leads/LeadStatusBadge';

const COUNTRIES = ['SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'EG', 'JO'];
const SOURCES: LeadSource[] = ['manual', 'referral'];
/** The version of the consent wording the operator read out or showed; kept with the consent time. */
const DEFAULT_TEXT_VERSION = 'console-v1';

const flatten = (rows: Specialty[]): Specialty[] => rows.flatMap((s) => [s, ...flatten(s.children ?? [])]);

/**
 * 028 US12 (contracts/ui.md *Leads*, MVP v1.23 §26 G5–G6): the manual entry form. While the e-mail or phone is typed, the book
 * is checked for the same person (e-mail first, then the phone with the country's dialling code) and the match is offered to
 * open instead of a duplicate. The lawful basis, where the contact came from and the three consents (with the wording version)
 * are recorded with the lead.
 */
export default function LeadNew() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [busy, setBusy] = useState(false);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [match, setMatch] = useState<LeadMatch | null>(null);
  const [v, setV] = useState({
    source: 'manual' as LeadSource, name: '', clinic_name: '', role: '', city: '', country: 'SA', language: 'ar', phone: '', email: '',
    specialty_id: '', plan_interest: '', branches: '', staff_size: '', lawful_basis: 'own_request' as LawfulBasis, contact_origin: '',
    consent_contact: false, consent_marketing: false, consent_progress: false, text_version: DEFAULT_TEXT_VERSION,
  });
  const set = <K extends keyof typeof v>(field: K, value: (typeof v)[K]) => {
    setV((current) => ({ ...current, [field]: value }));
    clearField(field);
  };

  useEffect(() => {
    registryApi
      .specialties()
      .then((tree) => setSpecialties(flatten(tree)))
      .catch(() => setSpecialties([]));
  }, []);

  // The live duplicate check: after a short pause in typing, ask the book whether this person is already there.
  useEffect(() => {
    const email = v.email.trim();
    const phone = v.phone.trim();
    if (!email && phone.replace(/\D/g, '').length < 6) {
      setMatch(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      leadsApi
        .match({ email: email || undefined, phone: phone || undefined, country: v.country })
        .then(setMatch)
        .catch(() => setMatch(null));
    }, 400);
    return () => clearTimeout(timer);
  }, [v.email, v.phone, v.country]);

  const anyConsent = v.consent_contact || v.consent_marketing || v.consent_progress;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setBusy(true);
    const text = (value: string) => value.trim() || undefined;
    const number = (value: string) => (value.trim() ? Number(value) : undefined);
    const input: NewLeadInput = {
      source: v.source,
      contact: { name: text(v.name), clinic_name: text(v.clinic_name), role: text(v.role), city: text(v.city), country: v.country, language: v.language, phone: text(v.phone), email: text(v.email) },
      interest: { specialty_id: v.specialty_id || undefined, plan_interest: text(v.plan_interest), branches: number(v.branches), staff_size: number(v.staff_size) },
      lawful_basis: v.lawful_basis,
      contact_origin: text(v.contact_origin),
      ...(anyConsent ? { consents: { contact: v.consent_contact, marketing: v.consent_marketing, progress: v.consent_progress, text_version: text(v.text_version) } } : {}),
    };
    try {
      const result = await leadsApi.create(input);
      toast.show({ variant: 'success', message: result.matched ? t('leads.create.matched') : t('leads.create.done') });
      navigate(`/leads/${result.lead.id}`);
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const input = (field: 'name' | 'clinic_name' | 'role' | 'city' | 'phone' | 'email' | 'plan_interest' | 'branches' | 'staff_size' | 'contact_origin', label: string, extra: Record<string, unknown> = {}, errorKey: string = field) => (
    <Input name={field} label={t(label)} value={v[field]} error={fieldErrors[errorKey]} onChange={(e) => set(field, e.target.value)} {...extra} />
  );

  return (
    <>
      <Link to="/leads" className="mb-ds-3 inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
        {t('leads.back')}
      </Link>
      <PageHeader title={t('leads.create.title')} subtitle={t('leads.create.subtitle')} />
      <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-ds-5">
        {banner && <Alert variant="error">{banner}</Alert>}
        {match && (
          <Alert variant="warning">
            <div data-testid="lead-match">
            <p>{t('leads.create.match', { on: t(`leads.create.matched_on.${match.matched_on}`) })}</p>
            <p className="mt-ds-1 flex flex-wrap items-center gap-ds-2">
              <LeadStatusBadge status={match.status} />
              <Link to={`/leads/${match.id}`} className="font-medium text-primary hover:underline">
                {match.name || match.clinic_name || match.id.slice(0, 8)}
              </Link>
              <span className="text-sm text-text-secondary">{t('leads.create.match_hint')}</span>
            </p>
            </div>
          </Alert>
        )}
        <Card title={t('leads.create.contact')}>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            {input('name', 'leads.create.name', {}, 'contact.name')}
            {input('clinic_name', 'leads.create.clinic_name', {}, 'contact.clinic_name')}
            {input('role', 'leads.create.role', {}, 'contact.role')}
            {input('city', 'leads.create.city', {}, 'contact.city')}
            <Select name="country" label={t('tenants.country')} value={v.country} options={COUNTRIES.map((c) => ({ value: c, label: c }))} onChange={(e) => set('country', e.target.value)} />
            <Select
              name="language"
              label={t('leads.create.language')}
              value={v.language}
              options={[{ value: 'ar', label: t('tenant_create.locales.ar') }, { value: 'en', label: t('tenant_create.locales.en') }]}
              onChange={(e) => set('language', e.target.value)}
            />
            {input('phone', 'leads.create.phone', { dir: 'ltr', hint: t('leads.create.phone_hint') }, 'contact.phone')}
            {input('email', 'leads.create.email', { dir: 'ltr', type: 'email' }, 'contact.email')}
          </div>
        </Card>
        <Card title={t('leads.create.interest')}>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            <Select
              name="specialty_id"
              label={t('leads.create.specialty')}
              placeholder={t('leads.create.no_specialty')}
              value={v.specialty_id}
              options={specialties.map((s) => ({ value: s.id, label: i18n.language === 'ar' ? s.name_ar : s.name }))}
              error={fieldErrors['interest.specialty_id']}
              onChange={(e) => set('specialty_id', e.target.value)}
            />
            {input('plan_interest', 'leads.create.plan_interest', {}, 'interest.plan_interest')}
            {input('branches', 'leads.create.branches', { type: 'number', min: 0 }, 'interest.branches')}
            {input('staff_size', 'leads.create.staff_size', { type: 'number', min: 0 }, 'interest.staff_size')}
          </div>
        </Card>
        <Card title={t('leads.create.basis_card')}>
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            <Select name="source" label={t('leads.source')} value={v.source} options={SOURCES.map((s) => ({ value: s, label: t(`leads.sources.${s}`) }))} onChange={(e) => set('source', e.target.value as LeadSource)} />
            <Select
              name="lawful_basis"
              label={t('leads.create.lawful_basis')}
              value={v.lawful_basis}
              options={LAWFUL_BASES.map((b) => ({ value: b, label: t(`leads.bases.${b}`) }))}
              error={fieldErrors.lawful_basis}
              onChange={(e) => set('lawful_basis', e.target.value as LawfulBasis)}
            />
            <div className="sm:col-span-2">{input('contact_origin', 'leads.create.origin', { hint: t('leads.create.origin_hint') }, 'contact_origin')}</div>
          </div>
        </Card>
        <Card title={t('leads.create.consents')}>
          <p className="mb-ds-3 text-sm text-text-secondary">{t('leads.create.consents_hint')}</p>
          <div className="flex flex-col gap-ds-3">
            <Toggle name="consent_contact" label={t('leads.consents.contact')} checked={v.consent_contact} onChange={(on) => set('consent_contact', on)} />
            <Toggle name="consent_marketing" label={t('leads.consents.marketing')} checked={v.consent_marketing} onChange={(on) => set('consent_marketing', on)} />
            <Toggle name="consent_progress" label={t('leads.consents.progress')} checked={v.consent_progress} onChange={(on) => set('consent_progress', on)} />
            {anyConsent && (
              <Input
                name="text_version"
                label={t('leads.create.text_version')}
                hint={t('leads.create.text_version_hint')}
                dir="ltr"
                value={v.text_version}
                error={fieldErrors['consents.text_version']}
                onChange={(e) => set('text_version', e.target.value)}
              />
            )}
          </div>
        </Card>
        <div className="flex gap-ds-3">
          <Button type="submit" isLoading={busy}>
            {match ? t('leads.create.save_anyway') : t('common.save')}
          </Button>
          <Link to="/leads" className="inline-flex">
            <Button type="button" variant="secondary">
              {t('common.cancel')}
            </Button>
          </Link>
        </div>
      </form>
    </>
  );
}
