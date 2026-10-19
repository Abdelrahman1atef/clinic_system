import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Checkbox, Input, Select, Textarea, buttonClassName } from '@clinic/ui';
import { fill, localePath } from '../i18n/fill';
import type { Copy } from '../i18n';
import { bySlug, nameOf, specialties, type Lang, type Snapshot } from '../data/site';
import { attribution, postPublic, solvedPow, type SubmitResult } from './api';
import { initIslandI18n } from './i18n';
import { configureTracking, track } from './track';

/**
 * 031 (LANDING §5 S6; MVP §26 G15–G18): the specialty request form — minimal and progressive, a mobile or an e-mail,
 * the contact consent required and the other two optional (each with the versioned text), the bot check solved in the
 * background, the answer never echoing what was typed; values survive a dropped connection.
 */
export const COUNTRIES = ['SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'EG', 'JO'] as const;
export const countryOptions = (lang: Lang) => {
  const names = new Intl.DisplayNames([lang], { type: 'region' });
  return COUNTRIES.map((code) => ({ value: code, label: names.of(code) ?? code }));
};
const OTHER = '__other__';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RequestFormProps {
  lang: Lang;
  copy: Copy;
  snapshot: Snapshot;
  apiBase: string;
}

interface Values {
  specialty: string;
  specialty_text: string;
  name: string;
  role: string;
  clinic_name: string;
  country: string;
  city: string;
  phone: string;
  email: string;
  need: string;
  design_partner: boolean;
  contact: boolean;
  marketing: boolean;
  progress: boolean;
}

const EMPTY: Values = {
  specialty: '', specialty_text: '', name: '', role: 'doctor', clinic_name: '', country: 'SA', city: '', phone: '', email: '', need: '',
  design_partner: false, contact: false, marketing: false, progress: false,
};

export const validateRequest = (v: Values, e: Copy['forms']['errors']): Record<string, string> => {
  const errors: Record<string, string> = {};
  if (!v.specialty || (v.specialty === OTHER && !v.specialty_text.trim())) errors[v.specialty === OTHER ? 'specialty_text' : 'specialty'] = e.required;
  if (!v.name.trim()) errors.name = e.required;
  if (!v.phone.trim() && !v.email.trim()) errors.phone = e.contact;
  if (v.email.trim() && !EMAIL.test(v.email.trim())) errors.email = e.email;
  if (!v.contact) errors.contact = e.consent;
  return errors;
};

export function RequestForm({ lang, copy, snapshot, apiBase }: RequestFormProps) {
  initIslandI18n(lang, copy.kit);
  const t = copy.forms;
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<'idle' | 'checking' | 'sending'>('idle');
  const [result, setResult] = useState<SubmitResult | null>(null);

  useEffect(() => {
    configureTracking(apiBase);
    const params = new URL(window.location.href).searchParams;
    const slug = params.get('s');
    setValues((v) => ({ ...v, specialty: slug && bySlug(slug, snapshot) ? slug : v.specialty, design_partner: params.get('partner') === '1' || v.design_partner }));
  }, [apiBase, snapshot]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateRequest(values, t.errors);
    setErrors(found);
    if (Object.keys(found).length) return;
    setResult(null);
    setPhase('checking');
    const pow = await solvedPow(apiBase).catch(() => null);
    if (!pow) {
      setPhase('idle');
      setResult({ ok: false, kind: 'challenge' });
      return;
    }
    setPhase('sending');
    const other = values.specialty === OTHER;
    const answer = await postPublic(
      apiBase,
      'specialty-requests',
      {
        specialty: other ? null : values.specialty,
        specialty_text: other ? values.specialty_text.trim() : null,
        name: values.name.trim(),
        role: values.role,
        clinic_name: values.clinic_name.trim() || null,
        country: values.country,
        city: values.city.trim() || null,
        phone: values.phone.trim() || null,
        email: values.email.trim() || null,
        need: values.need.trim() || null,
        design_partner: values.design_partner,
        consents: { contact: values.contact, marketing: values.marketing, progress: values.progress },
        language: lang,
        attribution: attribution(),
        pow,
      },
      lang
    );
    setPhase('idle');
    setResult(answer);
    if (answer.ok) track('specialty_request_submitted', { specialty: other ? 'other' : values.specialty, design_partner: values.design_partner });
    else if (answer.kind === 'validation') setErrors(answer.fields);
  };

  if (result?.ok) {
    const chosen = bySlug(values.specialty, snapshot);
    return (
      <div role="status" className="space-y-ds-3 rounded-md border border-border bg-surface p-ds-5">
        <h2 className="text-h2 text-text">{result.status === 'already_listed' ? t.already_listed : t.thanks_title}</h2>
        {result.status !== 'already_listed' && <p className="text-md text-text-secondary">{fill(t.thanks_text, lang, { specialty: chosen ? nameOf(chosen, lang) : values.specialty_text })}</p>}
        <a href={localePath('/dentistry/', lang)} className={buttonClassName({ variant: 'secondary' })}>{t.meanwhile}</a>
      </div>
    );
  }

  const failure = result && !result.ok && result.kind !== 'validation' ? t.errors[result.kind] : null;
  const options = [
    { value: '', label: '—' },
    ...specialties(snapshot).map((s) => ({ value: s.slug, label: s.parent ? `— ${nameOf(s, lang)}` : nameOf(s, lang) })),
    { value: OTHER, label: copy.journey.request_unlisted },
  ];

  return (
    <form onSubmit={submit} noValidate className="space-y-ds-4 rounded-md border border-border bg-surface p-ds-5">
      {failure && <Alert variant="error">{failure}</Alert>}
      <Select name="specialty" label={t.specialty} required value={values.specialty} options={options} error={errors.specialty} onChange={(e) => set('specialty', e.target.value)} />
      {values.specialty === OTHER && <Input name="specialty_text" label={t.specialty_text} required maxLength={100} value={values.specialty_text} error={errors.specialty_text} onChange={(e) => set('specialty_text', e.target.value)} />}
      <div className="grid gap-ds-4 md:grid-cols-2">
        <Input name="name" label={t.name} required maxLength={120} autoComplete="name" value={values.name} error={errors.name} onChange={(e) => set('name', e.target.value)} />
        <Select name="role" label={t.role} value={values.role} options={Object.entries(t.roles).map(([value, label]) => ({ value, label }))} onChange={(e) => set('role', e.target.value)} />
        <Input name="clinic_name" label={t.clinic_name} maxLength={150} autoComplete="organization" value={values.clinic_name} onChange={(e) => set('clinic_name', e.target.value)} />
        <Select name="country" label={t.country} value={values.country} options={countryOptions(lang)} onChange={(e) => set('country', e.target.value)} />
        <Input name="city" label={t.city} maxLength={100} autoComplete="address-level2" value={values.city} onChange={(e) => set('city', e.target.value)} />
        <Input name="phone" type="tel" dir="ltr" label={t.phone} hint={t.contact_hint} autoComplete="tel" value={values.phone} error={errors.phone} onChange={(e) => set('phone', e.target.value)} />
        <Input name="email" type="email" dir="ltr" label={t.email} autoComplete="email" value={values.email} error={errors.email} onChange={(e) => set('email', e.target.value)} />
      </div>
      <Textarea name="need" label={t.need} maxLength={280} value={values.need} onChange={(e) => set('need', e.target.value)} />
      <Checkbox name="design_partner" label={t.design_partner} checked={values.design_partner} onChange={(e) => set('design_partner', e.target.checked)} />
      <div className="space-y-ds-2 rounded-sm bg-surface-subtle p-ds-3">
        <Checkbox name="consent_contact" label={t.consent_contact} checked={values.contact} onChange={(e) => set('contact', e.target.checked)} />
        {errors.contact && <p role="alert" className="text-sm text-danger-text">{errors.contact}</p>}
        <Checkbox name="consent_marketing" label={t.consent_marketing} checked={values.marketing} onChange={(e) => set('marketing', e.target.checked)} />
        <Checkbox name="consent_progress" label={t.consent_progress} checked={values.progress} onChange={(e) => set('progress', e.target.checked)} />
      </div>
      <Button type="submit" isLoading={phase !== 'idle'}>{phase === 'checking' ? t.checking : phase === 'sending' ? t.sending : t.submit_request}</Button>
    </form>
  );
}

export default RequestForm;
