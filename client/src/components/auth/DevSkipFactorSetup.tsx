import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as authApi from '../../api/auth';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { Alert, Button } from '../ui';

/**
 * Development only (owner request 2026-10-24): *Skip for now* on the authenticator set-up step. `FactorSetup` loads this
 * component lazily behind `import.meta.env.DEV` (as `DevQuickLogin`), so a production build contains neither it nor its
 * request, and the server route exists only on the dev router (NODE_ENV=development with DEV_QUICK_LOGIN).
 */
export default function DevSkipFactorSetup({ challengeToken }: { challengeToken: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const skip = async () => {
    setBusy(true);
    setError(null);
    try {
      login(await authApi.skipFactorSetupDev(challengeToken));
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-ds-5 space-y-ds-2 border-t border-border pt-ds-4">
      {error && <Alert variant="error">{error}</Alert>}
      <Button variant="ghost" className="w-full" isLoading={busy} onClick={() => void skip()}>
        {t('mfa.dev_skip')}
      </Button>
      <p className="text-center text-sm text-text-secondary">{t('mfa.dev_skip_hint')}</p>
    </div>
  );
}
