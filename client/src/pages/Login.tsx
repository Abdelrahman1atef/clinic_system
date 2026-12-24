import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { lastEmail, returnPath } from '../context/sessionReturn';
import * as authApi from '../api/auth';
import { googleSignInConfigured, signInWithGoogle } from '../auth/firebase';
import { expiryReason } from '../api/client';
import { isChallenge, type FactorChallenge } from '../api/mfa';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { useTenantHost } from '../hooks/useTenantHost';
import { useInstallation } from '../hooks/useInstallation';
import AuthLayout from '../layout/AuthLayout';
import ClinicChooser from '../components/auth/ClinicChooser';
import { Alert, Button, Input, Toggle } from '../components/ui';

// DEVELOPMENT ONLY: one-click sign-in per user (server DEV_QUICK_LOGIN). `import.meta.env.DEV` is the literal `false`
// in a production build, so the bundler drops this branch, the dynamic import and the component's chunk entirely.
const DevQuickLogin = import.meta.env.DEV ? lazy(() => import('../components/auth/DevQuickLogin')) : null;

export default function Login() {
  const location = useLocation();
  const state = location.state as { notice?: string; challenge?: FactorChallenge; email?: string } | null;
  // 014 R6: after a session expiry the email is already there; 031: so is the one a sign-up found already in use.
  const [email, setEmail] = useState(() => state?.email ?? lastEmail());
  const [password, setPassword] = useState('');
  // *Keep me signed in*: off by default, so a sign-in that ignores it is today's session. It lengthens this device's session
  // (12 h idle, 30 days absolute, counted from the first sign-in) and nothing else - the code step is asked for either way.
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const { t } = useTranslation();
  const { login, isAuthenticated, sessionExpired } = useAuth();
  const endReason = sessionExpired ? expiryReason() : null;
  const navigate = useNavigate();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const notice = state?.notice;
  // 028 (MVP v1.23 §6 rule 22): after a correct password (or a password reset) the second step — a code or a recovery code.
  const [challenge, setChallenge] = useState<FactorChallenge | null>(() => (state?.challenge?.challenge === 'code' ? state.challenge : null));
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  // 034 (§25 L13): a clinic's own address shows its name and logo; an address nobody holds says so.
  const host = useTenantHost();
  const brand = host.kind === 'clinic' ? host.brand : null;
  // 079 (#358): a clinic's own machine has no trial and no sign-up, so the offer below is not made there.
  const installation = useInstallation();
  // 035 (MVP v1.31 §6 rule 29): a person in several clinics with none to open by itself chooses one.
  const [choice, setChoice] = useState<authApi.ClinicChoice['choose'] | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  // #702: the Google step — busy while the popup is open and the token is on its way, and the reason to show if it did not get there.
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  /** The end of a sign-in step: the code step, the hand-over to the clinic's own address, or the session. */
  const finish = (result: Awaited<ReturnType<typeof authApi.chooseMembership>>) => {
    if (isChallenge(result)) takeChallenge(result);
    else if (authApi.isHandoff(result)) authApi.followHandoff(result);
    else login(result);
  };

  const handleChoose = async (userId: string) => {
    if (!choice) return;
    reset();
    setOpening(userId);
    try {
      finish(await authApi.chooseMembership(choice.token, userId));
      setChoice(null);
    } catch (err) {
      // An expired or spent choice: back to the password with the reason.
      setChoice(null);
      setFromError(err);
    } finally {
      setOpening(null);
    }
  };

  useEffect(() => {
    if (isAuthenticated) navigate(returnPath(location.state) ?? '/dashboard', { replace: true });
  }, [isAuthenticated, navigate, location.state]);

  /** A challenge either shows the code step here or sends the user to set the factor up. */
  const takeChallenge = (next: FactorChallenge) => {
    if (next.challenge === 'factor_setup') {
      navigate('/factor-setup', { replace: true, state: { challenge_token: next.challenge_token } });
      return;
    }
    setChallenge(next);
    setCode('');
    setUseRecovery(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      const result = await authApi.login(email, password, remember);
      if (authApi.isChoice(result)) setChoice(result.choose);
      // §6 rule 34: a first-time password — choose your own first (the token travels in the router state, never the address).
      else if (authApi.isPasswordChange(result)) navigate('/reset-password', { replace: true, state: { first: true, token: result.password_change.token } });
      else finish(result);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  /**
   * #702: sign in with Google. The SDK is imported on demand inside the press, and the Firebase ID token it hands back is the credential the
   * server verifies — this screen never decides who anyone is, and never sees a password for a Google account.
   */
  const handleGoogle = async () => {
    reset();
    setGoogleError(null);
    setGoogleBusy(true);
    try {
      const answer = await signInWithGoogle();
      if ('failure' in answer) {
        // Closing the popup is the person changing their mind, not a failure worth a red banner.
        if (answer.failure !== 'cancelled') setGoogleError(answer.failure === 'blocked' ? 'login.google_blocked' : 'login.google_failed');
        return;
      }
      const result = await authApi.loginWithGoogle(answer.idToken, remember);
      if (authApi.isChoice(result)) setChoice(result.choose);
      else finish(result);
    } catch (err) {
      setFromError(err);
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    reset();
    setLoading(true);
    try {
      const result = await authApi.verifyFactor(challenge.challenge_token, useRecovery ? { recovery_code: code.trim() } : { code: code.trim() });
      if (authApi.isHandoff(result)) authApi.followHandoff(result);
      else login(result);
    } catch (err) {
      // A challenge that expired answers with its own message; the footer link starts again from the password.
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  if (host.kind === 'unknown') {
    return (
      <AuthLayout title={t('tenant_host.unknown_title')}>
        <div className="space-y-ds-5 text-center">
          <p className="text-md text-text-secondary">{t('tenant_host.unknown_body')}</p>
          {host.mainUrl && (
            <a href={`${host.mainUrl}/login`} className="font-semibold text-primary hover:underline">
              {t('tenant_host.main_sign_in')}
            </a>
          )}
        </div>
      </AuthLayout>
    );
  }

  if (choice) {
    return (
      <AuthLayout
        brand={brand}
        title={t('clinic_choice.title')}
        footer={
          <Button type="button" variant="ghost" size="sm" onClick={() => setChoice(null)}>
            {t('auth.back_to_login')}
          </Button>
        }
      >
        <div className="space-y-ds-5">
          <p className="text-md text-text-secondary">{t('clinic_choice.hint')}</p>
          {banner && (
            <Alert variant="error" className="text-center">
              {banner}
            </Alert>
          )}
          <ClinicChooser memberships={choice.memberships} busyId={opening} onChoose={(id) => void handleChoose(id)} />
        </div>
      </AuthLayout>
    );
  }

  if (challenge) {
    return (
      <AuthLayout
        brand={brand}
        title={t('mfa.code_title')}
        footer={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setChallenge(null);
              setCode('');
              reset();
            }}
          >
            {t('auth.back_to_login')}
          </Button>
        }
      >
        <form className="space-y-ds-5" onSubmit={handleVerify} noValidate>
          <p className="text-md text-text-secondary">{useRecovery ? t('mfa.recovery_hint') : t('mfa.code_hint')}</p>
          {banner && (
            <Alert variant="error" className="text-center">
              {banner}
            </Alert>
          )}
          <Input
            name="code"
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            required
            dir="ltr"
            autoFocus
            label={useRecovery ? t('mfa.recovery_code') : t('mfa.code')}
            value={code}
            error={fieldErrors.code ?? fieldErrors.recovery_code}
            onChange={(e) => {
              setCode(e.target.value);
              clearField('code');
            }}
          />
          <Button type="submit" isLoading={loading} className="w-full">
            {t('mfa.verify')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => {
              setUseRecovery((value) => !value);
              setCode('');
              reset();
            }}
          >
            {useRecovery ? t('mfa.use_code') : t('mfa.use_recovery')}
          </Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      brand={brand}
      title={t('login.title')}
      footer={
        <>
          <Link to="/forgot-password" state={{ email }} className="text-primary hover:underline">
            {t('login.forgot_password')}
          </Link>
          {/* 031 US4: a new clinic starts its own trial - where this installation has one. On a clinic's own machine the
              sign-up route is refused, so the offer would be a link to a page that cannot work (#358). */}
          {installation?.signup && (
            <span className="text-text-secondary">
              {t('login.new_clinic')}{' '}
              <Link to="/signup" className="font-semibold text-primary hover:underline">
                {t('login.start_trial')}
              </Link>
            </span>
          )}
        </>
      }
      below={
        DevQuickLogin && (
          <Suspense fallback={null}>
            <DevQuickLogin />
          </Suspense>
        )
      }
    >
      <form className="space-y-ds-5" onSubmit={handleSubmit} noValidate>
        {notice && !banner && <Alert variant="success">{notice}</Alert>}
        {sessionExpired && !banner && (
          <Alert variant={endReason === 'deleted' ? 'warning' : 'info'}>
            {t(endReason === 'idle' ? 'auth.signed_out_idle' : endReason === 'hours' ? 'auth.signed_out_hours' : endReason === 'deleted' ? 'auth.organization_deleted' : 'auth.session_expired')}
          </Alert>
        )}
        {banner && (
          <Alert variant="error" className="text-center">
            {banner}
          </Alert>
        )}

        <Input
          type="email"
          name="email"
          autoComplete="username"
          required
          label={t('login.email')}
          value={email}
          error={fieldErrors.email}
          onChange={(e) => {
            setEmail(e.target.value);
            clearField('email');
          }}
        />

        <Input
          type="password"
          revealable
          name="password"
          autoComplete="current-password"
          required
          label={t('login.password')}
          value={password}
          error={fieldErrors.password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearField('password');
          }}
        />

        {/* The design system owns every form control (constitution IV / FR-017): `Toggle` is the kit's checkbox, and it
            carries the label wiring this needs. The kit has no tick-box control yet - see the issue filed for it. */}
        <Toggle name="remember_me" checked={remember} onChange={setRemember} label={t('login.remember_me')} />

        <Button type="submit" isLoading={loading} className="w-full">
          {loading ? t('login.signing_in') : t('login.sign_in')}
        </Button>

        {/* #702: offered only where the server says it can verify a Firebase token AND this build carries the Firebase web config — the two
            halves have to agree, and a build with neither shows exactly what it showed before. */}
        {installation?.google_sign_in && googleSignInConfigured && (
          <div className="space-y-ds-4 border-t border-border pt-ds-5">
            <p className="text-center text-sm text-text-secondary">{t('login.or')}</p>
            <Button type="button" variant="secondary" className="w-full" isLoading={googleBusy} onClick={() => void handleGoogle()}>
              {googleBusy ? t('login.google_signing_in') : t('login.google_sign_in')}
            </Button>
            {googleError && <Alert variant="error">{t(googleError)}</Alert>}
          </div>
        )}
      </form>
    </AuthLayout>
  );
}
