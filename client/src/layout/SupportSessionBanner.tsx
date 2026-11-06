import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '../components/ui';
import { useAuth } from '../context/AuthContext';

const pad = (n: number) => String(n).padStart(2, '0');

/** `mm:ss` of the time left (never negative). */
export const countdown = (msLeft: number): string => {
  const total = Math.max(0, Math.floor(msLeft / 1000));
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
};

/**
 * 028 US8 (MVP v1.23 section 25 P51): during a support session the clinic app says so, on every page - who is acting
 * (the operator), as whom, whether it is read-only or full, how long is left - and offers *End session*. Quiet in an
 * ordinary session. The API ends the session at its expiry; the countdown is only a courtesy.
 */
export default function SupportSessionBanner() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const session = user?.support_session;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [session]);

  if (!session) return null;
  const left = new Date(session.ends_at).getTime() - now;
  return (
    <div data-app-chrome>
      <Alert variant="warning" className="rounded-none">
        <div className="flex flex-wrap items-center justify-between gap-ds-3">
          <span>
            {t('support_session.banner', {
              operator: session.operator_name,
              mode: t(`support_session.mode.${session.mode}`),
              user: `${user?.first_name ?? ''} ${user?.last_name ?? ''}`.trim(),
            })}{' '}
            <strong>{t('support_session.time_left', { time: countdown(left) })}</strong>
          </span>
          <Button variant="secondary" size="sm" onClick={() => void logout()}>
            {t('support_session.end')}
          </Button>
        </div>
      </Alert>
    </div>
  );
}
