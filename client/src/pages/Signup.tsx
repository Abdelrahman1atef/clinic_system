import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { PowSolution } from '@clinic/ui/pow';
import * as publicApi from '../api/public';
import { isApiError } from '../api/client';
import { countryName } from '../utils/countries';
import { siteLink } from '../utils/public-site';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Checkbox, Input, SegmentedControl, Select, Skeleton } from '../components/ui';

/**
 * 031 (MVP v1.26 §26 G21; spec US4): *Start free trial*. The public site links here with `?s=<specialty>&lang=<ar|en>`.
 * Only *available* and *partial* specialties can be chosen; another one in the address offers *Request my specialty* on
 * the public site instead. The bot-check puzzle is solved in the background while the form is filled in, and a new one
 * is started after every use (each puzzle is single-use).
 */
const OPERATING_COUNTRIES = ['SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'EG', 'JO'];

type Values = Omit<publicApi.SignupInput, 'terms_version' | 'accept_terms' | 'language' | 'attribution' | 'owner_is_provider'>;

/** 049 (MVP v1.47 §5 SR8): "Do you also treat patients?" — nothing chosen until the person answers. */
type TreatsAnswer = 'yes' | 'no';

const EMPTY: Values = { clinic_name: '', first_name: '', last_name: '', email: '', phone: '', password: '', country: 'SA', city: '', specialty: '' };

type Phase = { kind: 'loading' } | { kind: 'closed' } | { kind: 'form' } | { kind: 'check_email'; email: string } | { kind: 'sign_in_instead'; email: string };

export default function Signup() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const arabic = i18n.language === 'ar';
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [termsVersion, setTermsVersion] = useState('');
  const [registry, setRegistry] = useState<publicApi.PublicSpecialty[]>([]);
  const [values, setValues] = useState<Values>(EMPTY);
  const [accept, setAccept] = useState(false);
  const [treats, setTreats] = useState<TreatsAnswer | null>(null);
  const [treatsError, setTreatsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resent, setResent] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const pow = useRef<Promise<PowSolution | null> | null>(null);

  const nextPow = () => {
    pow.current = publicApi.solvedPow().catch(() => null);
  };
  const takePow = async () => {
    const solution = await (pow.current ?? publicApi.solvedPow().catch(() => null));
    nextPow();
    return solution;
  };

  useEffect(() => {
    const lang = params.get('lang');
    if ((lang === 'ar' || lang === 'en') && lang !== i18n.language) void i18n.changeLanguage(lang);
    // Read once when the page opens (the address is the public site's hand-off).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([publicApi.signupOptions(), publicApi.specialties()])
      .then(([options, list]) => {
        if (cancelled) return;
        setTermsVersion(options.terms_version);
        setRegistry(list);
        const wanted = list.find((s) => s.slug === params.get('s'));
        if (wanted && publicApi.canSignUpWith(wanted.status)) setValues((v) => ({ ...v, specialty: wanted.slug }));
        setPhase({ kind: 'form' });
        nextPow();
      })
      .catch((err) => {
        if (cancelled) return;
        if (isApiError(err) && err.status === 404) setPhase({ kind: 'closed' });
        else {
          setFromError(err);
          setPhase({ kind: 'form' });
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nameOf = (s: publicApi.PublicSpecialty) => (arabic ? s.name_ar : s.name);
  const specialtyOptions = useMemo(() => {
    const bySlug = new Map(registry.map((s) => [s.slug, s]));
    return registry
      .filter((s) => publicApi.canSignUpWith(s.status))
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => {
        const parent = s.parent ? bySlug.get(s.parent) : undefined;
        return { value: s.slug, label: nameOf(s), group: parent ? nameOf(parent) : undefined };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registry, arabic]);

  /** `?s=` named a specialty the product does not serve yet (G21: the form becomes *Request my specialty*). */
  const notReady = useMemo(() => {
    const wanted = registry.find((s) => s.slug === params.get('s'));
    return wanted && !publicApi.canSignUpWith(wanted.status) ? wanted : null;
  }, [registry, params]);

  const set = (field: keyof Values) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    clearField(field);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    // 049 (§5 SR8): the answer decides whether the Owner can book and start visits at once — it is never assumed.
    if (treats === null) {
      setTreatsError(t('signup.treats_patients_required'));
      return;
    }
    setLoading(true);
    try {
      const result = await publicApi.signup(
        { ...values, terms_version: termsVersion, accept_terms: accept, language: arabic ? 'ar' : 'en', owner_is_provider: treats === 'yes' },
        await takePow()
      );
      setPhase(result.status === 'check_email' ? { kind: 'check_email', email: values.email.trim() } : { kind: 'sign_in_instead', email: values.email.trim() });
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (phase.kind !== 'check_email') return;
    reset();
    setLoading(true);
    try {
      await publicApi.resendSignup(phase.email, await takePow());
      setResent(true);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  const signInLink = (
    <Link to="/login" className="text-primary hover:underline">
      {t('signup.have_account')}
    </Link>
  );

  if (phase.kind === 'loading') {
    return (
      <AuthLayout wide title={t('signup.title')}>
        <Skeleton variant="block" />
      </AuthLayout>
    );
  }

  if (phase.kind === 'closed') {
    return (
      <AuthLayout wide title={t('signup.title')} footer={signInLink}>
        <Alert variant="info">{t('signup.closed')}</Alert>
      </AuthLayout>
    );
  }

  if (phase.kind === 'sign_in_instead') {
    return (
      <AuthLayout wide title={t('signup.title')}>
        <Alert variant="info">{t('signup.sign_in_instead')}</Alert>
        <Link to="/login" state={{ email: phase.email }} className="mt-ds-5 block text-center font-semibold text-primary hover:underline">
          {t('login.sign_in')}
        </Link>
      </AuthLayout>
    );
  }

  if (phase.kind === 'check_email') {
    return (
      <AuthLayout
        wide
        title={t('signup.check_title')}
        footer={
          <Button type="button" variant="ghost" size="sm" onClick={() => setPhase({ kind: 'form' })}>
            {t('signup.wrong_email')}
          </Button>
        }
      >
        <div className="space-y-ds-5">
          <p className="text-md text-text-secondary">{t('signup.check_body', { email: phase.email })}</p>
          {banner && <Alert variant="error">{banner}</Alert>}
          {resent && !banner && <Alert variant="success">{t('signup.resent')}</Alert>}
          <Button type="button" variant="secondary" isLoading={loading} className="w-full" onClick={handleResend}>
            {t('signup.resend')}
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout wide title={t('signup.title')} footer={signInLink}>
      <form className="space-y-ds-4" onSubmit={handleSubmit} noValidate>
        <p className="text-md text-text-secondary">{t('signup.intro')}</p>
        {notReady && (
          <Alert variant="info">
            {t('signup.not_ready', { specialty: nameOf(notReady) })}{' '}
            <a href={`${siteLink('/specialties/request/', i18n.language)}?s=${encodeURIComponent(notReady.slug)}`} className="font-semibold underline">
              {t('signup.request_specialty')}
            </a>
          </Alert>
        )}
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input name="clinic_name" required autoComplete="organization" label={t('signup.clinic_name')} value={values.clinic_name} error={fieldErrors.clinic_name} onChange={(e) => set('clinic_name')(e.target.value)} />
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Input name="first_name" required autoComplete="given-name" label={t('signup.first_name')} value={values.first_name} error={fieldErrors.first_name} onChange={(e) => set('first_name')(e.target.value)} />
          <Input name="last_name" required autoComplete="family-name" label={t('signup.last_name')} value={values.last_name} error={fieldErrors.last_name} onChange={(e) => set('last_name')(e.target.value)} />
        </div>
        <Input type="email" name="email" required autoComplete="email" dir="ltr" label={t('signup.email')} value={values.email} error={fieldErrors.email} onChange={(e) => set('email')(e.target.value)} />
        <Input type="tel" name="phone" required autoComplete="tel" dir="ltr" label={t('signup.phone')} value={values.phone} error={fieldErrors.phone} onChange={(e) => set('phone')(e.target.value)} />
        <Input
          type="password" revealable
          name="password"
          required
          autoComplete="new-password"
          dir="ltr"
          label={t('signup.password')}
          hint={t('signup.password_hint')}
          value={values.password}
          error={fieldErrors.password}
          onChange={(e) => set('password')(e.target.value)}
        />
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="country"
            required
            label={t('signup.country')}
            value={values.country}
            error={fieldErrors.country}
            options={OPERATING_COUNTRIES.map((code) => ({ value: code, label: countryName(code, arabic) }))}
            onChange={(e) => set('country')(e.target.value)}
          />
          <Input name="city" required autoComplete="address-level2" label={t('signup.city')} value={values.city} error={fieldErrors.city} onChange={(e) => set('city')(e.target.value)} />
        </div>
        <Select
          name="specialty"
          required
          label={t('signup.specialty')}
          placeholder={t('signup.specialty_placeholder')}
          value={values.specialty}
          error={fieldErrors.specialty}
          options={specialtyOptions}
          onChange={(e) => set('specialty')(e.target.value)}
        />
        <a href={siteLink('/specialties/request/', i18n.language)} className="block text-sm text-primary hover:underline">
          {t('signup.specialty_missing')}
        </a>
        <SegmentedControl<TreatsAnswer>
          name="owner_is_provider"
          required
          label={t('signup.treats_patients')}
          hint={t('signup.treats_patients_hint')}
          options={[
            { value: 'yes', label: t('common.yes') },
            { value: 'no', label: t('common.no') },
          ]}
          value={treats}
          error={treatsError ?? fieldErrors.owner_is_provider}
          onChange={(answer) => {
            setTreats(answer);
            setTreatsError(null);
            clearField('owner_is_provider');
          }}
        />
        <Checkbox
          name="accept_terms"
          checked={accept}
          onChange={(e) => {
            setAccept(e.target.checked);
            clearField('accept_terms');
          }}
          label={
            <span>
              {t('signup.accept_before')}{' '}
              <a href={siteLink('/legal/terms/', i18n.language)} target="_blank" rel="noreferrer" className="text-primary underline">
                {t('signup.terms')}
              </a>{' '}
              {t('signup.accept_and')}{' '}
              <a href={siteLink('/legal/privacy/', i18n.language)} target="_blank" rel="noreferrer" className="text-primary underline">
                {t('signup.privacy')}
              </a>
            </span>
          }
        />
        {(fieldErrors.accept_terms || fieldErrors.terms_version) && <p className="text-sm text-danger-text">{fieldErrors.accept_terms ?? fieldErrors.terms_version}</p>}
        <Button type="submit" isLoading={loading} className="w-full">
          {t('signup.submit')}
        </Button>
        <p className="text-center text-sm text-text-secondary">{t('signup.trial_note')}</p>
      </form>
    </AuthLayout>
  );
}
