import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import * as notificationsApi from '../api/notifications';
import type { NotificationPreference } from '../api/notifications';
import { isApiError } from '../api/client';
import { Alert, Button, PageHeader, Toggle, useToast } from '../components/ui';

/**
 * 079 WP-14 T095: what this person is told, and the few things the clinic will not let them stop hearing.
 *
 * The screen draws the server's list and the server's `switchable`, and decides nothing itself: a type the clinic needs somebody to
 * act on (a patient message that failed, a bill to collect) arrives `switchable: false` and stays on, with the reason shown beside it
 * rather than a switch that would be refused.
 *
 * Toggling is optimistic and reverts on refusal, because a switch that moved and stayed moved would tell this person they had been
 * heard when the clinic had refused. The refusal is whatever the server answered - a **400 with a localised message and no `code`** for
 * a fixed type - so the screen shows that message; it does not read a code, because this failure does not carry one.
 *
 * What a reader should check by eye, since no case in this repository renders it in a browser: the four rows and their order, a fixed
 * row's toggle that does not move and its explanation, a switchable row that stays where it was put after a reload, and the banner with
 * a retry when the list itself cannot be read.
 */
export default function NotificationPreferences() {
  const { t } = useTranslation();
  const toast = useToast();
  const [items, setItems] = useState<NotificationPreference[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await notificationsApi.preferences());
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
      setItems(null);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const change = async (item: NotificationPreference, enabled: boolean) => {
    // Optimistic, and reverted on refusal: a toggle that moves and then quietly stays moved would tell this person they had been heard
    // when the clinic had refused. The refusal names the type and why, so the banner can say which one.
    setItems((current) => current?.map((row) => (row.type === item.type ? { ...row, enabled } : row)) ?? null);
    setBusy(item.type);
    try {
      const saved = await notificationsApi.setPreference(item.type, enabled);
      setItems((current) => current?.map((row) => (row.type === saved.type ? saved : row)) ?? null);
    } catch (err) {
      setItems((current) => current?.map((row) => (row.type === item.type ? item : row)) ?? null);
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('notification.preferences.failed') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl p-ds-4">
      <PageHeader title={t('notification.preferences.title')} subtitle={t('notification.preferences.subtitle')} icon={<Bell />} />

      {error && (
        <Alert variant="error" className="mb-ds-4">
          <div className="flex flex-wrap items-center justify-between gap-ds-3">
            <span>{error}</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>{t('notification.preferences.retry')}</Button>
          </div>
        </Alert>
      )}

      {items === null && !error && <p className="text-md text-text-secondary">{t('common.loading')}</p>}

      {items && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {items.map((item) => {
            // A switchable type explains itself if the catalogue has a line for it; one that does not yet shows no sentence rather than
            // its own key. A fixed type always shows the reason, because that is the whole answer to "why can I not turn this off".
            const hint = item.switchable ? t(`notification.preferences.hint.${item.type}`, { defaultValue: '' }) : t('notification.preferences.fixed');
            return (
            <li key={item.type} className="flex items-start justify-between gap-ds-4 p-ds-4" data-testid={`preference-${item.type}`}>
              <div className="min-w-0">
                <p className="text-md font-medium text-text">{t(`notification.preferences.type.${item.type}`)}</p>
                {hint && <p className="mt-1 text-sm text-text-secondary">{hint}</p>}
              </div>
              <Toggle
                checked={item.enabled}
                disabled={!item.switchable || busy === item.type}
                aria-label={t(`notification.preferences.type.${item.type}`)}
                onChange={(next) => void change(item, next)}
              />
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
