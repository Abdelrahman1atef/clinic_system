import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../components/ui';
import { useConnection } from '../api/connection';

const SERVICE_RECOVERY_DELAY_MS = 1000;

/**
 * 026 (R28, D17, FR-041): a bar above the page — *No connection* while the browser is offline (it takes
 * priority: the service may be perfectly fine, the browser just has no network), else *Service restarting*
 * after no response or a 502/503/504. `AppShell` mounts it once above every signed-in route, and `AuthLayout` above the
 * sign-in card - the screen that used to sit blank while the API said nothing (issue #950).
 */
export default function ConnectionBanner({ className = '' }: { className?: string } = {}) {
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
      <div data-app-chrome className={className}>
        <Alert variant="warning" className="rounded-none">
          {t('connection.offline')}
        </Alert>
      </div>
    );
  }
  if (showRestarting) {
    return (
      <div data-app-chrome className={className}>
        <Alert variant="warning" className="rounded-none">
          {t('connection.restarting')}
        </Alert>
      </div>
    );
  }
  // Issue 249: what is on screen came from a kept copy. `strategies.ts:83` produces that only after a read got no answer (no response, or 502/503/504), so the honest
  // sentence is that the service did not answer and anything entered since may be lost - not the outage sentence, and not reassurance either: a write fails the
  // same way, so telling someone their typing is safe is how it gets lost twice.
  if (data === 'saved') {
    return (
      <div data-app-chrome className={className}>
        <Alert variant="warning" className="rounded-none">
          {t('connection.saved_data')}
        </Alert>
      </div>
    );
  }
  return null;
}
