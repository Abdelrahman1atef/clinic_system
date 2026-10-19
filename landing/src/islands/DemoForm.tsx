import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Checkbox, Input, Select } from '@clinic/ui';
import type { Copy } from '../i18n';
import { bySlug, nameOf, specialties, type Lang, type Snapshot } from '../data/site';
import { attribution, postPublic, solvedPow, type SubmitResult } from './api';
import { countryOptions } from './RequestForm';
import { initIslandI18n } from './i18n';
import { configureTracking, track } from './track';

/** 031 (LANDING §5 S9; MVP §26 G15–G18): the demo request — a lead `demo_request` with its preferred time and channel. */
interface Values {
  name: string;
  clinic_name: string;
  role: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  preferred_time: string;
  channel: string;
  specialty: string;
  contact: boolean;
  marketing: boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const validateDemo = (v: Values, e: Copy['forms']['errors']): Record<string, string> => {
  const errors: Record<string, string> = {};
  if (!v.name.trim()) errors.name = e.required;
  if (!v.clinic_name.trim()) errors.clinic_name = e.required;
  if (!v.city.trim()) errors.city = e.required;
  if (!v.phone.trim()) errors.phone = e.required;
  if (v.email.trim() && !EMAIL.test(v.email.trim())) errors.email = e.email;
  if (!v.contact) errors.contact = e.consent;
  return errors;
};

export function DemoForm({ lang, copy, snapshot, apiBase }: { lang: Lang; copy: Copy; snapshot: Snapshot; apiBase: string }) {
  initIslandI18n(lang, copy.kit);
  const t = copy.forms;
  const [values, setValues] = useState<Values>({
    name: '', clinic_name: '', role: 'owner', city: '', country: 'SA', phone: '', email: '', preferred_time: 'any', channel: 'whatsapp', specialty: 'dentistry', contact: false, marketing: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  useEffect(() => {
    configureTracking(apiBase);
    const slug = new URL(window.location.href).searchParams.get('s');
    if (slug && bySlug(slug, snapshot)) setValues((v) => ({ ...v, specialty: slug }));
  }, [apiBase, snapshot]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateDemo(values, t.errors);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    setResult(null);
    const pow = await solvedPow(apiBase).catch(() => null);
    if (!pow) {
      setBusy(false);
      setResult({ ok: false, kind: 'challenge' });
      return;
    }
    const answer = await postPublic(
      apiBase,
      'demo-requests',
      {
        name: values.name.trim(), clinic_name: values.clinic_name.trim(), role: values.role, city: values.city.trim(), country: values.country,
        phone: values.phone.trim(), email: values.email.trim() || null, preferred_time: values.preferred_time, channel: values.channel,
        specialty: values.specialty || null, consents: { contact: values.contact, marketing: values.marketing }, language: lang, attribution: attribution(), pow,
      },
      lang
    );
    setBusy(false);
    setResult(answer);
    if (answer.ok) track('demo_request_submitted', { specialty: values.specialty });
    else if (answer.kind === 'validation') setErrors(answer.fields);
  };

  if (result?.ok) {
    return (
      <div role="status" className="rounded-md border border-border bg-surface p-ds-5">
        <h2 className="text-h2 text-text">{t.thanks_demo}</h2>
      </div>
    );
  }

  const failure = result && !result.ok && result.kind !== 'validation' ? t.errors[result.kind] : null;
  return (
    <form onSubmit={submit} noValidate className="space-y-ds-4 rounded-md border border-border bg-surface p-ds-5">
      {failure && <Alert variant="error">{failure}</Alert>}
      <div className="grid gap-ds-4 md:grid-cols-2">
        <Input name="name" label={t.name} required autoComplete="name" value={values.name} error={errors.name} onChange={(e) => set('name', e.target.value)} />
        <Input name="clinic_name" label={t.clinic_name} required autoComplete="organization" value={values.clinic_name} error={errors.clinic_name} onChange={(e) => set('clinic_name', e.target.value)} />
        <Select name="role" label={t.role} value={values.role} options={Object.entries(t.roles).map(([value, label]) => ({ value, label }))} onChange={(e) => set('role', e.target.value)} />
        <Select name="specialty" label={t.specialty} value={values.specialty} options={specialties(snapshot).map((s) => ({ value: s.slug, label: nameOf(s, lang) }))} onChange={(e) => set('specialty', e.target.value)} />
        <Select name="country" label={t.country} value={values.country} options={countryOptions(lang)} onChange={(e) => set('country', e.target.value)} />
        <Input name="city" label={t.city} required value={values.city} error={errors.city} onChange={(e) => set('city', e.target.value)} />
        <Input name="phone" type="tel" dir="ltr" label={t.phone} required autoComplete="tel" value={values.phone} error={errors.phone} onChange={(e) => set('phone', e.target.value)} />
        <Input name="email" type="email" dir="ltr" label={t.email} autoComplete="email" value={values.email} error={errors.email} onChange={(e) => set('email', e.target.value)} />
        <Select name="preferred_time" label={t.preferred_time} value={values.preferred_time} options={Object.entries(t.times).map(([value, label]) => ({ value, label }))} onChange={(e) => set('preferred_time', e.target.value)} />
        <Select name="channel" label={t.channel} value={values.channel} options={Object.entries(t.channels).map(([value, label]) => ({ value, label }))} onChange={(e) => set('channel', e.target.value)} />
      </div>
      <div className="space-y-ds-2 rounded-sm bg-surface-subtle p-ds-3">
        <Checkbox name="consent_contact" label={t.consent_contact} checked={values.contact} onChange={(e) => set('contact', e.target.checked)} />
        {errors.contact && <p role="alert" className="text-sm text-danger-text">{errors.contact}</p>}
        <Checkbox name="consent_marketing" label={t.consent_marketing} checked={values.marketing} onChange={(e) => set('marketing', e.target.checked)} />
      </div>
      <Button type="submit" isLoading={busy}>{busy ? t.sending : t.submit_demo}</Button>
    </form>
  );
}

export default DemoForm;
