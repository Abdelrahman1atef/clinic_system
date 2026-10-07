import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { lastEmail, returnPath } from '../context/sessionReturn';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input } from '../components/ui';

// DEVELOPMENT ONLY: one-click sign-in per user (server DEV_QUICK_LOGIN). `import.meta.env.DEV` is the literal `false`
// in a production build, so the bundler drops this branch, the dynamic import and the component's chunk entirely.
const DevQuickLogin = import.meta.env.DEV ? lazy(() => import('../components/auth/DevQuickLogin')) : null;

export default function Login() {
  // 014 R6: after a session expiry the email is already there.
  const [email, setEmail] = useState(lastEmail);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { t } = useTranslation();
  const { login, isAuthenticated, sessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const notice = (location.state as { notice?: string } | null)?.notice;

  useEffect(() => {
    if (isAuthenticated) navigate(returnPath(location.state) ?? '/dashboard', { replace: true });
  }, [isAuthenticated, navigate, location.state]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      const result = await authApi.login(email, password);
      login(result, result.user);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={t('login.title')}
      footer={
        <Link to="/forgot-password" state={{ email }} className="text-primary hover:underline">
          {t('login.forgot_password')}
        </Link>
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
        {sessionExpired && !banner && <Alert variant="info">{t('auth.session_expired')}</Alert>}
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

        <Button type="submit" isLoading={loading} className="w-full">
          {loading ? t('login.signing_in') : t('login.sign_in')}
        </Button>
      </form>
    </AuthLayout>
  );
}
