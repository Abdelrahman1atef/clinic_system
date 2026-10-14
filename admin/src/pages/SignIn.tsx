import { Suspense, lazy, useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';

// DEVELOPMENT ONLY: one-click sign-in of the dev platform owner (server DEV_QUICK_LOGIN). `import.meta.env.DEV` is the
// literal `false` in a production build, so the component and its requests are removed from the bundle entirely.
const DevSignIn = import.meta.env.DEV ? lazy(() => import('../components/DevSignIn')) : null;

/**
 * Sign in (contracts/ui.md): e-mail and password, then the authenticator code — or a recovery code. An administrator
 * whose authenticator is not set up yet is sent on to the set-up screen. Three steps, one screen.
 */
export default function SignIn() {
  const { t } = useTranslation();
  const { signIn, status, sessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (status === 'signed-in') navigate((location.state as { from?: string } | null)?.from ?? '/', { replace: true });
  }, [status, navigate, location.state]);

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setLoading(true);
    try {
      const result = await authApi.login(email, password);
      if (result.challenge === 'factor_setup') navigate('/factor-setup', { state: { challenge_token: result.challenge_token }, replace: true });
      else setChallenge(result.challenge_token);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!challenge) return;
    reset();
    setLoading(true);
    try {
      const session = await authApi.factorVerify(challenge, recoveryMode ? { recovery_code: code } : { code });
      signIn(session);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  if (challenge) {
    return (
      <AuthLayout title={t('signin.code_title')}>
        <form className="space-y-ds-5" onSubmit={submitCode} noValidate>
          {banner && (
            <Alert variant="error" className="text-center">
              {banner}
            </Alert>
          )}
          <Input
            name={recoveryMode ? 'recovery_code' : 'code'}
            inputMode={recoveryMode ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoFocus
            required
            dir="ltr"
            label={recoveryMode ? t('signin.recovery_code') : t('signin.code')}
            hint={recoveryMode ? t('signin.recovery_hint') : t('signin.code_hint')}
            value={code}
            error={fieldErrors.code ?? fieldErrors.recovery_code}
            onChange={(e) => {
              setCode(e.target.value);
              clearField('code');
            }}
          />
          <Button type="submit" isLoading={loading} className="w-full">
            {t('signin.verify')}
          </Button>
          <div className="flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setRecoveryMode((on) => !on);
                setCode('');
                reset();
              }}
            >
              {recoveryMode ? t('signin.use_code') : t('signin.use_recovery')}
            </Button>
          </div>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('signin.title')}>
      <form className="space-y-ds-5" onSubmit={submitPassword} noValidate>
        {sessionExpired && !banner && <Alert variant="info">{t('signin.session_expired')}</Alert>}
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
          label={t('signin.email')}
          value={email}
          error={fieldErrors.email}
          onChange={(e) => {
            setEmail(e.target.value);
            clearField('email');
          }}
        />
        <Input
          type="password"
          name="password"
          autoComplete="current-password"
          required
          label={t('signin.password')}
          value={password}
          error={fieldErrors.password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearField('password');
          }}
        />
        <Button type="submit" isLoading={loading} className="w-full">
          {t('signin.continue')}
        </Button>
      </form>
      {DevSignIn && (
        <Suspense fallback={null}>
          <DevSignIn />
        </Suspense>
      )}
    </AuthLayout>
  );
}
