import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../components/ui';
import { useConnection } from '../api/connection';

const SERVICE_RECOVERY_DELAY_MS = 1000;

/**
 * 026 (R28, D17, FR-041): a bar above the page — *No connection* while the browser is offline (it takes
 * priority: the service may be perfectly fine, the browser just has no network), else *Service restarting*
 * after no response or a 502/503/504. `AppShell` mounts it once, above every route.
 */
export default function ConnectionBanner() {
  const { t } = useTranslation();
  const { online, service, data } = useConnection();
  const [showRestarting, setShowRestarting] = useState(service === 'restarting');

  if (service === 'restarting' && !showRestarting) {
    setShowRestarting(true);
  }

  useEffect(() => {
    if (service === 'restarting' || !showRestarting) return;
    // Concurrent requests can alternate between success and failure. Wait for recovery to hold.
    const timer = window.setTimeout(() => setShowRestarting(false), SERVICE_RECOVERY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [service, showRestarting]);

  if (!online) {
    return (
      <div data-app-chrome>
        <Alert variant="warning" className="rounded-none">
          {t('connection.offline')}
        </Alert>
      </div>
    );
  }
  if (showRestarting) {
    return (
      <div data-app-chrome>
        <Alert variant="warning" className="rounded-none">
          {t('connection.restarting')}
        </Alert>
      </div>
    );
  }
  // #249: what is on screen came from a kept copy. That is worth saying, and it is not the same sentence as an outage - the old code used the outage one,
  // which told the clinic its work might not have saved while the service was answering everything else.
  if (data === 'saved') {
    return (
      <div data-app-chrome>
        <Alert variant="warning" className="rounded-none">
          {t('connection.saved_data')}
        </Alert>
      </div>
    );
  }
  return null;
}
