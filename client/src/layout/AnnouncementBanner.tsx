import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../components/ui';
import * as authApi from '../api/auth';

const POLL_MS = 60_000;

type Notice = NonNullable<authApi.TenantStatusResult['announcements']>[number];

/**
 * 028 US14 (FR-064, contracts/ui.md): critical announcements ride the status bar until their window ends. They come from
 * `GET /auth/status` (already in the user's language, role- and audience-matched, minus what the user dismissed in the bell),
 * read when the shell opens and again every minute, in the same place as the clinic status bar. Quiet when there is none, or
 * when the status cannot be read.
 */
export default function AnnouncementBanner() {
  const { t, i18n } = useTranslation();
  const [notices, setNotices] = useState<Notice[]>([]);

  const refresh = useCallback(async () => {
    try {
      setNotices((await authApi.tenantStatus()).announcements ?? []);
    } catch {
      /* the next poll tries again */
    }
  }, []);

  // The language is part of the request, so a language switch re-reads the same notices in the new language.
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, i18n.language]);

  if (notices.length === 0) return null;
  return (
    <div data-testid="announcement-banner" data-app-chrome>
      {notices.map((notice) => (
        <div key={notice.id} data-testid={`announcement-notice-${notice.id}`}>
          <Alert variant="error" className="rounded-none">
            <span className="sr-only">{t('alerts.announcement')}: </span>
            <strong className="font-semibold">{notice.title}</strong>
            {notice.body && <span className="ms-ds-2">{notice.body}</span>}
          </Alert>
        </div>
      ))}
    </div>
  );
}
