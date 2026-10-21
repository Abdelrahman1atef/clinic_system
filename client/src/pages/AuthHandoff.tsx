import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { isApiError } from '../api/client';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Skeleton } from '../components/ui';

/**
 * 034 (MVP v1.30 §6 rule 27): the end of a hand-over. Someone signed in on another clinic's address and was sent here
 * with a single-use code in the address fragment (never sent to a server log); it is redeemed once for this address's
 * session, then the fragment is cleared.
 */
export default function AuthHandoff() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login } = useAuth();
  // Read once, before the fragment is cleared.
  const [code] = useState(() => new URLSearchParams(window.location.hash.replace(/^#/, '')).get('code'));
  const [error, setError] = useState<string | null>(() => (code ? null : t('handoff.invalid')));
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    if (!code) return;
    authApi
      .redeemHandoff(code)
      .then((result) => {
        login(result);
        navigate('/dashboard', { replace: true });
      })
      .catch((err: unknown) => setError(isApiError(err) && err.status !== 401 ? err.message : t('handoff.invalid')));
  }, [code, login, navigate, t]);

  return (
    <AuthLayout title={t('handoff.title')} footer={error ? <Link to="/login" className="text-primary hover:underline">{t('auth.back_to_login')}</Link> : undefined}>
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : (
        <div className="space-y-ds-3" aria-busy="true">
          <p className="text-center text-md text-text-secondary">{t('handoff.signing_in')}</p>
          <Skeleton />
        </div>
      )}
    </AuthLayout>
  );
}
