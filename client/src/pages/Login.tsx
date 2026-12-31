import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { lastEmail, returnPath } from '../context/sessionReturn';
import * as authApi from '../api/auth';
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
  // 064 (owner 2026-12-30): the field takes the sign-in name — or an address, which every person who signed in before
  // names existed still has. `lastEmail` keeps the last thing typed here, whatever it was.
  const [identifier, setIdentifier] = useState(() => state?.email ?? lastEmail());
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
  // #754: a Google sign-in comes back through the address bar (a redirect has no JSON body to read), so its refusal arrives here.
  const googleErrorCode = new URLSearchParams(location.search).get('google_error');
  // The address carries the bare code (`google_sign_in_expired`) - the server owns that format (`codeOf` in the controller). It is
  // accepted with or without the namespace too, so an older server cannot put `errors.errors.…` on the screen.
  const googleError = googleErrorCode ? (googleErrorCode.startsWith('errors.') ? googleErrorCode : `errors.${googleErrorCode}`) : null;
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
      const result = await authApi.login(identifier, password, remember);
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
          {/* 064: the reset link goes to the account's e-mail, so only an address typed here is worth carrying over. */}
          <Link to="/forgot-password" state={{ email: identifier.includes('@') ? identifier : '' }} className="text-primary hover:underline">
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
        {googleError && !banner && (
          <Alert variant="error" className="text-center">
            {t(googleError)}
          </Alert>
        )}

        <Input
          type="text"
          name="identifier"
          autoComplete="username"
          required
          dir="ltr"
          label={t('login.identifier')}
          hint={t('login.identifier_hint')}
          value={identifier}
          error={fieldErrors.identifier}
          onChange={(e) => {
            setIdentifier(e.target.value);
            clearField('identifier');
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
      </form>

      {/* #754: the extra method, offered only where the installation says it has it - the hosted web build with a client configured.
          A clinic's own machine answers false, and its Google routes refuse as well, so the two can never disagree. */}
      {installation?.google_sign_in && (
        <div className="space-y-ds-4">
          <p className="text-center text-sm text-text-secondary">{t('login.or')}</p>
          <Button type="button" variant="ghost" className="w-full" onClick={() => window.location.assign(authApi.googleStartUrl(remember))}>
            {t('login.continue_with_google')}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
