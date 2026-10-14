import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, useToast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import type { TenantBanner } from '../api/auth';
import { TENANT_READ_ONLY_EVENT } from '../api/client';

const POLL_MS = 60_000;

/**
 * 027 (MVP v1.22 §25 P11–P12, contracts/ui.md): the bar above the page for a clinic that is past due (Owners), suspended
 * (everyone: changes and patient reminders are paused) or cancelled (Owners). It starts from the sign-in payload,
 * re-reads `GET /auth/status` every minute while it shows, and again whenever the API refuses a change because the clinic
 * is read-only — with a toast, except for background saves (preferences, read-marks). Quiet when there is no banner.
 */
export default function TenantStatusBanner() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const initial = user?.organization?.banner ?? null;
  // The last answer of the status endpoint, kept with the sign-in banner it was read against (a new session starts again).
  const [fetched, setFetched] = useState<{ from: TenantBanner | null; banner: TenantBanner | null } | null>(null);
  const banner = fetched && fetched.from === initial ? fetched.banner : initial;

  const refresh = useCallback(async () => {
    try {
      const status = await authApi.tenantStatus();
      setFetched({ from: initial, banner: status.organization.banner });
    } catch {
      /* the next poll tries again */
    }
  }, [initial]);

  useEffect(() => {
    const onReadOnly = (event: Event) => {
      if (!(event as CustomEvent<{ background?: boolean }>).detail?.background) toast.show({ variant: 'warning', message: t('tenant_banner.read_only_toast') });
      void refresh();
    };
    window.addEventListener(TENANT_READ_ONLY_EVENT, onReadOnly);
    return () => window.removeEventListener(TENANT_READ_ONLY_EVENT, onReadOnly);
  }, [refresh, toast, t]);

  useEffect(() => {
    if (!banner) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [banner, refresh]);

  if (!banner) return null;
  return (
    <Alert variant={banner === 'suspended' ? 'warning' : banner === 'cancelled' ? 'error' : 'info'} className="rounded-none">
      {t(`tenant_banner.${banner}`)}
    </Alert>
  );
}
