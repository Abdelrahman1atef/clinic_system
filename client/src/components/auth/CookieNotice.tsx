import { useTranslation } from 'react-i18next';
import { Alert } from '../ui';

/**
 * 026 (edge case: cookies blocked): shown once, right after sign-in, when the browser will not keep the
 * session cookie — the page still works for this load, but a reload will sign the user out.
 */
export default function CookieNotice() {
  const { t } = useTranslation();
  if (typeof navigator === 'undefined' || navigator.cookieEnabled) return null;
  return (
    <Alert variant="warning" className="mb-ds-4">
      {t('auth.cookies_blocked')}
    </Alert>
  );
}
