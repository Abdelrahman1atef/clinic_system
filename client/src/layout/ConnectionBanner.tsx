import { useTranslation } from 'react-i18next';
import { Alert } from '../components/ui';
import { useConnection } from '../api/connection';

/**
 * 026 (R28, D17, FR-041): a bar above the page — *No connection* while the browser is offline (it takes
 * priority: the service may be perfectly fine, the browser just has no network), else *Service restarting*
 * while the API interceptor is retrying reads after no response or a 502/503/504. Quiet (renders nothing) the
 * rest of the time. `AppShell` mounts it once, above every route.
 */
export default function ConnectionBanner() {
  const { t } = useTranslation();
  const { online, service } = useConnection();

  if (!online) {
    return (
      <div data-app-chrome>
        <Alert variant="warning" className="rounded-none">
          {t('connection.offline')}
        </Alert>
      </div>
    );
  }
  if (service === 'restarting') {
    return (
      <div data-app-chrome>
        <Alert variant="warning" className="rounded-none">
          {t('connection.restarting')}
        </Alert>
      </div>
    );
  }
  return null;
}
