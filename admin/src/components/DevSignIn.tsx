import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@clinic/ui';
import * as devApi from '../api/dev';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

/**
 * DEVELOPMENT ONLY — one click signs in the dev platform owner (server `DEV_QUICK_LOGIN`, mounted only with
 * NODE_ENV=development). The sign-in page loads this component lazily behind `import.meta.env.DEV`, so a production build
 * contains neither it nor its requests. When the server does not offer it (flag off, no owner yet) it renders nothing.
 */
export default function DevSignIn() {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  const [admin, setAdmin] = useState<{ name: string; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    devApi
      .peek()
      .then((found) => {
        if (!cancelled) setAdmin(found);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!admin) return null;

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      signIn(await devApi.signIn());
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-ds-5 space-y-ds-3 border-t border-border pt-ds-5">
      {error && <Alert variant="error">{error}</Alert>}
      <Button type="button" variant="secondary" className="w-full" isLoading={busy} onClick={() => void go()}>
        {t('signin.dev_button')}
      </Button>
      <p className="text-center text-sm text-text-secondary">
        {t('signin.dev_hint')} <span dir="ltr">{admin.email}</span>
      </p>
    </div>
  );
}
