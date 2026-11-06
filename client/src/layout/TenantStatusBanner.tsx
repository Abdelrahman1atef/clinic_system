import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, useToast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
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
  const { can } = usePermissions();
  const initial = user?.organization?.banner ?? null;
  const initialDays = user?.organization?.trial_days_left ?? null;
  // The last answer of the status endpoint, kept with the sign-in banner it was read against (a new session starts again).
  const [fetched, setFetched] = useState<{ from: TenantBanner | null; banner: TenantBanner | null; days: number | null } | null>(null);
  const current = fetched && fetched.from === initial ? fetched : null;
  const banner = current ? current.banner : initial;
  const daysLeft = current ? current.days : initialDays;

  const refresh = useCallback(async () => {
    try {
      const status = await authApi.tenantStatus();
      setFetched({ from: initial, banner: status.organization.banner, days: status.organization.trial_days_left ?? null });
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
  // 028 (P41): *Trial - N days left* for Owners (the last day has its own wording); *Trial ended - contact us* during the grace.
  const text = banner === 'trial' ? (daysLeft === 0 ? t('tenant_banner.trial_last_day') : t('tenant_banner.trial', { days: daysLeft ?? 0 })) : t(`tenant_banner.${banner}`);
  // 032 (MVP v1.27 §25 rules B3, B10): the Owner goes from the bar straight to *Choose a plan* or *Pay now*.
  const action = can('subscription', 'manage') ? (banner === 'trial' || banner === 'trial_ended' || banner === 'cancelled' ? 'choose_plan' : 'pay_now') : null;
  return (
    <div data-app-chrome>
      <Alert variant={banner === 'suspended' ? 'warning' : banner === 'cancelled' || banner === 'trial_ended' ? 'error' : 'info'} className="rounded-none">
        <span>{text}</span>
        {action && (
          <Link to="/admin/subscription" className="ms-ds-2 font-semibold underline">
            {t(`tenant_banner.${action}`)}
          </Link>
        )}
      </Alert>
    </div>
  );
}
