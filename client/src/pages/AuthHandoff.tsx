import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { isApiError } from '../api/client';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Skeleton } from '../components/ui';

/**
 * 034 (MVP v1.30 §6 rule 27): the end of a hand-over. Someone signed in on another clinic's address and was sent here
 * with a single-use code in the address fragment (never sent to a server log). The fragment is cleared at once; the page asks the
 * server who the code signs in (a read that spends nothing) and signs in only when the person presses *Continue* (todo-later 652): a
 * link alone never opens a session, so a link someone else made - a code for THEIR account - cannot sign a visitor into it unasked.
 */
type Who = { name: string; name_ar: string | null; email: string };

export default function AuthHandoff() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { login } = useAuth();
  // Read once, before the fragment is cleared.
  const [code] = useState(() => new URLSearchParams(window.location.hash.replace(/^#/, '')).get('code'));
  const [error, setError] = useState<string | null>(() => (code ? null : t('handoff.invalid')));
  const [who, setWho] = useState<Who | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const fail = (err: unknown) => setError(isApiError(err) && err.status !== 401 ? err.message : t('handoff.invalid'));

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    if (!code) return;
    authApi.peekHandoff(code).then(setWho).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const proceed = () => {
    if (!code || busy) return;
    setBusy(true);
    authApi
      .redeemHandoff(code)
      .then((result) => {
        login(result);
        navigate('/dashboard', { replace: true });
      })
      .catch((err: unknown) => {
        setBusy(false);
        fail(err);
      });
  };

  const name = who ? (i18n.language === 'ar' && who.name_ar ? who.name_ar : who.name) : '';

  return (
    <AuthLayout title={t('handoff.title')} footer={error || who ? <Link to="/login" className="text-primary hover:underline">{error ? t('auth.back_to_login') : t('handoff.not_you')}</Link> : undefined}>
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : who ? (
        <div className="space-y-ds-4" data-testid="handoff-confirm">
          <p className="text-center text-md text-text">{t('handoff.confirm', { name, email: who.email })}</p>
          <Button className="w-full" isLoading={busy} onClick={proceed}>
            {t('handoff.continue')}
          </Button>
        </div>
      ) : (
        <div className="space-y-ds-3" aria-busy="true">
          <p className="text-center text-md text-text-secondary">{t('handoff.checking')}</p>
          <Skeleton />
        </div>
      )}
    </AuthLayout>
  );
}
