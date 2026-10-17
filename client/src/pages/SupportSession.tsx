import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Skeleton } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { isApiError } from '../api/client';
import AuthLayout from '../layout/AuthLayout';

/**
 * 028 US8 (MVP v1.23 section 25 P47, P51): the support-session entry. The console opens this page in a new tab with a
 * one-time code in the address fragment (`#code=...`, never sent to a server or logged); the page erases it from the
 * address at once, trades it at `POST /auth/support-session`, keeps the token in this tab's memory and goes to the
 * dashboard as the acted-as user. It is also the "session ended" screen: when the API reports the session over (or the
 * user presses *End session*), the tab lands here instead of on the sign-in page.
 */
export default function SupportSession() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login, supportEnded } = useAuth();
  const [failed, setFailed] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current || supportEnded) return;
    started.current = true;
    const code = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('code');
    // The code is single-use and secret: it leaves the address bar and the history before anything else happens.
    window.history.replaceState(null, '', window.location.pathname);
    if (!code) {
      setFailed(t('support_session.no_code'));
      return;
    }
    authApi
      .exchangeSupportCode(code)
      .then((result) => {
        login(result);
        navigate('/dashboard', { replace: true });
      })
      .catch((err: unknown) => setFailed(isApiError(err) && err.status === 429 ? t('support_session.too_many') : t('support_session.invalid_code')));
  }, [login, navigate, supportEnded, t]);

  if (supportEnded) {
    return (
      <AuthLayout title={t('support_session.ended_title')}>
        <Alert variant="info">{t('support_session.ended_body')}</Alert>
      </AuthLayout>
    );
  }
  if (failed) {
    return (
      <AuthLayout title={t('support_session.failed_title')}>
        <Alert variant="error">{failed}</Alert>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title={t('support_session.opening')}>
      <Skeleton variant="block" />
    </AuthLayout>
  );
}
