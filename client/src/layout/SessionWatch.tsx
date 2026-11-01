import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '../components/ui';
import { inSupportMode, lastInputAt, noteInput } from '../api/client';
import * as authApi from '../api/auth';

/** SEC-05 (finish plan D1): the server signs a session out after an hour without a real request. */
export const IDLE_LIMIT_MS = 60 * 60 * 1000;
/** The bar appears this long before it happens. */
export const WARN_BEFORE_MS = 2 * 60 * 1000;
const CHECK_EVERY_MS = 15 * 1000;

/**
 * Two minutes before the idle limit (counted from the last real input, not from polls) a bar says so, with *Stay signed in* —
 * one cheap request (the status read) that carries the activity header. Nothing shows in a support session (its token ends with its own session). The 12-hour
 * limit is not announced: that sign-out comes with the server's own message on the sign-in page.
 */
export default function SessionWatch() {
  const { t } = useTranslation();
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    if (inSupportMode()) return undefined;
    const check = () => {
      const remaining = IDLE_LIMIT_MS - (Date.now() - lastInputAt());
      setLeft(remaining > 0 && remaining <= WARN_BEFORE_MS ? remaining : null);
    };
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  if (left === null) return null;
  const stay = () => {
    noteInput(); // the click is itself input - its status read carries `X-User-Active`
    setLeft(null);
    void authApi.tenantStatus().catch(() => undefined);
  };
  return (
    <div data-testid="session-watch">
      <Alert variant="warning" className="rounded-none">
        <span>{t('session_watch.warning', { minutes: Math.max(1, Math.ceil(left / 60000)) })}</span>
        <Button size="sm" variant="secondary" className="ms-ds-2" onClick={stay}>
          {t('session_watch.stay')}
        </Button>
      </Alert>
    </div>
  );
}
