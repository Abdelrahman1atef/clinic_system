import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as publicApi from '../api/public';
import { isApiError } from '../api/client';
import { isChallenge } from '../api/mfa';
import { useAuth } from '../context/AuthContext';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input, Skeleton, useToast } from '../components/ui';

/**
 * 031 (MVP v1.26 §26 G21; spec US4 scenarios 2–3): the e-mailed link. Opening it creates the trial clinic and signs the
 * new Owner in — or sends them to set up the second factor first (every Owner needs one when it is enforced). A used or
 * expired link offers a new one right here. F1/F2 (planner 2026-11-03): a link used before says exactly that - never "your clinic is ready"
 * to someone who is not signed in - and offers sign-in.
 */
const inFlight = new Map<string, Promise<publicApi.VerifyResult>>();

/** One request per token even when React runs the effect twice (development) — a second one would race the first. */
const verifyOnce = (token: string) => {
  if (!inFlight.has(token)) inFlight.set(token, publicApi.verifySignup(token));
  return inFlight.get(token)!;
};

type Phase = 'verifying' | 'used' | 'expired' | 'invalid';

/** 079 WP-24 T138-02: the refusal the server sends for a link that ran out, read from its code rather than from its wording. */
const isExpiredLink = (err: unknown): boolean =>
  isApiError(err) && err.fieldErrorList.some((entry) => entry.code === 'signup_link_expired');

export default function SignupVerify() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { login } = useAuth();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [phase, setPhase] = useState<Phase>(token ? 'verifying' : 'invalid');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    verifyOnce(token)
      .then((result) => {
        if (cancelled) return;
        if (isChallenge(result)) {
          if (result.challenge === 'factor_setup') navigate('/factor-setup', { replace: true, state: { challenge_token: result.challenge_token } });
          else navigate('/login', { replace: true, state: { challenge: result } });
        } else if ('status' in result) {
          setPhase('used');
        } else {
          login(result);
          toast.show({ variant: 'success', message: t('signup.welcome') });
          navigate('/dashboard', { replace: true });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // A link that ran out is not a link that never was: the sign-up is still there, and the way back is a new link with the same e-mail.
        setPhase(isExpiredLink(err) ? 'expired' : 'invalid');
      });
    return () => {
      cancelled = true;
    };
  }, [token, navigate, login, toast, t]);

  const handleResend = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      await publicApi.resendSignup(email.trim(), await publicApi.solvedPow());
      setSent(true);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  if (phase === 'verifying') {
    return (
      <AuthLayout title={t('signup.verifying')}>
        <Skeleton variant="block" />
      </AuthLayout>
    );
  }

  if (phase === 'used') {
    return (
      <AuthLayout title={t('signup.used_title')}>
        <Alert variant="info">{t('signup.used_body')}</Alert>
        <Link to="/login" className="mt-ds-5 block text-center font-semibold text-primary hover:underline">
          {t('login.sign_in')}
        </Link>
      </AuthLayout>
    );
  }

  if (phase === 'expired') {
    return (
      <AuthLayout title={t('signup.expired_title')}>
        <form className="space-y-ds-5" onSubmit={handleResend} noValidate>
          <Alert variant="info">{t('signup.expired_body')}</Alert>
          {banner && <Alert variant="error">{banner}</Alert>}
          {sent && !banner ? (
            <Alert variant="success">{t('signup.resent')}</Alert>
          ) : (
            <>
              <Input
                type="email"
                name="email"
                required
                autoComplete="email"
                dir="ltr"
                label={t('signup.email')}
                value={email}
                error={fieldErrors.email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  clearField('email');
                }}
              />
              <Button type="submit" isLoading={loading} className="w-full">
                {t('signup.resend')}
              </Button>
            </>
          )}
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('signup.invalid_title')}
      footer={
        <Link to="/signup" className="text-primary hover:underline">
          {t('signup.start_again')}
        </Link>
      }
    >
      <form className="space-y-ds-5" onSubmit={handleResend} noValidate>
        <Alert variant="error">{t('signup.invalid_body')}</Alert>
        {banner && <Alert variant="error">{banner}</Alert>}
        {sent && !banner ? (
          <Alert variant="success">{t('signup.resent')}</Alert>
        ) : (
          <>
            <Input
              type="email"
              name="email"
              required
              autoComplete="email"
              dir="ltr"
              label={t('signup.email')}
              value={email}
              error={fieldErrors.email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearField('email');
              }}
            />
            <Button type="submit" isLoading={loading} className="w-full">
              {t('signup.resend')}
            </Button>
          </>
        )}
      </form>
    </AuthLayout>
  );
}
