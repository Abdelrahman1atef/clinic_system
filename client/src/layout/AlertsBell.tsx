import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Bell, CalendarCheck, Check, Clock, Megaphone, RotateCcw, ShieldAlert, X, type LucideIcon } from 'lucide-react';
import { alertsApi, type AlertItem, type Alerts, type AlertSeverity } from '../api/alerts';
import { notificationsApi, type NotificationItem, type NotificationPage } from '../api/notifications';
import { POLL_INTERVAL_MS } from '../components/appointments/todayGroups';
import { ACTIVITY_POLL_MS, BILLING_ACTIVITY_EVENT, VISIT_ACTIVITY_EVENT } from '../components/appointments/clinicActivity';
import { RecordListItem, Button, Popover, cn, useToast } from '../components/ui';
import { playChime, unlockSound } from '../components/appointments/callSound';
import { usePreference } from '../preferences/store';
import { timeAgo, dateLocale } from '../utils/date';

const ICONS: Record<string, LucideIcon> = {
  waiting: Clock,
  follow_up_due: CalendarCheck,
  recall_due: RotateCcw,
  coverage_expired: ShieldAlert,
  coverage_expiring: ShieldAlert,
  announcement: Megaphone,
};

const SEVERITY_TEXT: Record<AlertSeverity, string> = { info: 'text-info', warning: 'text-warning', danger: 'text-danger' };

/** contracts/ui.md *AlertsBell*: the bell lists the caller's unread notifications - the attention view - newest first, up to ten. */
const NOTIFICATIONS_TAKE = 10;

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

const ROW = 'flex items-start gap-ds-2 rounded-md px-ds-3 py-ds-2 text-sm text-text';
const LINK_ROW = `${ROW} transition-colors duration-base ease-ds hover:bg-sidebar-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`;

/**
 * 021 US17 (FR-110, MVP v1.16 §6 rule 12, research R32): the bell — the number of alerts worked out by the server from
 * the caller's own data, and the list, each alert a link to its source. Polled with the Today board (every 30 s while
 * the tab is visible) and again when opened; a failed poll keeps the last list.
 *
 * 023 US7 (contracts/ui.md *AlertsBell*): the caller's stored notifications join it - one count (alerts + unread
 * notifications); the panel lists the unread *Notifications* (how long ago) above the alerts. Opening one marks it read and follows its link;
 * *Mark all as read*. Visit activity is polled more frequently than the alerts.
 *
 * 079 WP-14 T092-02 (#825): the list asks for `unread: true`. The server orders by `(created_at, id)` and `unread` filters that order rather than sorting
 * it, because a cursor cannot name `is_read` - reading a row moves it in the order. So the attention view is the filtered stream, and a read notification
 * no longer pushes an unread one off the panel; the mixed list, read and unread together, is the notifications page.
 */
export default function AlertsBell() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const chatSound = usePreference('staff_chat_sound');
  const seen = useRef<Set<string> | null>(null);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [notifications, setNotifications] = useState<NotificationPage | null>(null);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const alertsSequence = useRef(0);
  const notificationsSequence = useRef(0);

  const loadAlerts = useCallback(async () => {
    const seq = ++alertsSequence.current;
    try {
      const next = await alertsApi.list();
      if (seq === alertsSequence.current) setAlerts(next);
    } catch {
      // keep the last list; the next poll tries again
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    const seq = ++notificationsSequence.current;
    try {
      const next = await notificationsApi.list({ take: NOTIFICATIONS_TAKE, unread: true });
      if (seq === notificationsSequence.current) setNotifications(next);
    } catch {
      // keep the last list; the next poll tries again
    }
  }, []);

  const load = useCallback(() => {
    void loadAlerts();
    void loadNotifications();
  }, [loadAlerts, loadNotifications]);

  useEffect(() => {
    load();
    const alertsTimer = setInterval(() => {
      if (visible()) void loadAlerts();
    }, POLL_INTERVAL_MS);
    const activityTimer = setInterval(() => {
      if (visible()) void loadNotifications();
    }, ACTIVITY_POLL_MS);
    const onVisibility = () => {
      if (visible()) load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      clearInterval(alertsTimer);
      clearInterval(activityTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }, [load, loadAlerts, loadNotifications]);

  useEffect(() => {
    window.addEventListener('pointerdown', unlockSound, { once: true });
    window.addEventListener('keydown', unlockSound, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockSound);
      window.removeEventListener('keydown', unlockSound);
    };
  }, []);

  const arabic = i18n.language.startsWith('ar');
  const formatDate = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC', dateStyle: 'medium' });

  // A parameter with an Arabic twin (`name` / `name_ar`, `company` / `company_ar`) reads in Arabic when there is one.
  const textOf = (item: AlertItem) => {
    const params: Record<string, string | number | null> = { ...item.params };
    if (arabic) {
      for (const [key, value] of Object.entries(item.params)) {
        if (key.endsWith('_ar') && typeof value === 'string' && value) params[key.slice(0, -3)] = value;
      }
    }
    if (typeof params.date === 'string') params.date = formatDate(params.date);
    // The number a text counts picks its plural form (Arabic has six) — the waiting alert counts its minutes.
    if (params.count === undefined && typeof params.minutes === 'number') params.count = params.minutes;
    return t(item.title_key, params);
  };

  const alertCount = alerts?.count ?? 0;
  const items = alerts?.items ?? [];
  // Already the attention view: the server sends unread rows only, newest first, so the panel needs no sort of its own.
  const notes = notifications?.items ?? [];
  const unread = notifications?.unread_count ?? 0;
  const count = alertCount + unread;
  const unreadLabel = unread > 0
    ? t(`notifications.unread_${new Intl.PluralRules(i18n.language).select(unread)}`, { count: unread })
    : '';
  const urgent = items.some((item) => item.severity !== 'info');

  /** 028 US14: hides an announcement for this user at once; a refusal (gone or not theirs) reloads the list. */
  const dismissAnnouncement = async (item: AlertItem) => {
    if (!item.id) return;
    alertsSequence.current += 1;
    setAlerts((prev) => (prev ? { count: Math.max(0, prev.count - 1), items: prev.items.filter((i) => i.id !== item.id) } : prev));
    try {
      await alertsApi.dismiss(item.id);
    } catch {
      void loadAlerts();
    }
  };

  const toggle = () => {
    if (!open) load();
    setOpen(!open);
  };

  /** Read at once on screen; the server is told in the background and a refusal (not the caller's any more) reloads. */
  const markRead = useCallback(async (note: NotificationItem) => {
    if (note.is_read) return;
    notificationsSequence.current += 1; // a poll already on its way must not bring the old state back
    setNotifications((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((n) => (n.id === note.id ? { ...n, is_read: true, read_at: new Date().toISOString() } : n)),
            unread_count: Math.max(0, prev.unread_count - 1),
          }
        : prev
    );
    try {
      await notificationsApi.markRead(note.id);
    } catch {
      void loadNotifications();
    }
  }, [loadNotifications]);

  useEffect(() => {
    if (!notifications) return;
    const previous = seen.current;
    if (previous && !visible()) return;
    const focused = document.hasFocus();
    const isChat = (note: NotificationItem) => note.type === 'system' && note.action_url?.startsWith('/staff-chat?conversation=');
    const arrivals = previous ? notifications.items.filter((note) => !note.is_read && !previous.has(note.id)) : [];
    const acknowledged = notifications.items.filter((note) => !previous || focused || !isChat(note));
    seen.current = new Set([...(previous ?? []), ...acknowledged.map((note) => note.id)].slice(-250));

    const chat = focused ? arrivals.find(isChat) : undefined;
    const href = chat?.action_url;
    if (chat && href) {
      toast.show({
        variant: 'info',
        message: chat.title,
        action: {
          label: t('staffChat.openConversation'),
          onClick: () => {
            setOpen(false);
            void markRead(chat);
            navigate(href);
          },
        },
      });
    }
    // The refresh events go out for every arrival; `audible` decides only whether the chime plays. A visit opened at the desk is silent on purpose
    // (#537), and that must not leave the board waiting for its 30-second poll: the event is what refreshes it at once.
    if (arrivals.length > 0) window.dispatchEvent(new Event(VISIT_ACTIVITY_EVENT));
    if (arrivals.some((note) => note.type === 'payment')) window.dispatchEvent(new Event(BILLING_ACTIVITY_EVENT));
    const audible = arrivals.filter((note) => note.audible);
    if ((chat && chatSound) || audible.length > 0) playChime({ quiet: true });
  }, [chatSound, markRead, navigate, notifications, t, toast]);

  const markAllRead = async () => {
    notificationsSequence.current += 1;
    const at = new Date().toISOString();
    setNotifications((prev) => (prev ? { ...prev, items: prev.items.map((n) => (n.is_read ? n : { ...n, is_read: true, read_at: at })), unread_count: 0 } : prev));
    try {
      await notificationsApi.markAllRead();
    } catch {
      void loadNotifications();
    }
  };

  const noteText = (note: NotificationItem) => (
    <span className="min-w-0 flex-1">
      {!note.is_read && <span className="sr-only">{t('notifications.unread_marker')}: </span>}
      <span className={cn('block', note.is_read ? 'font-medium text-text-secondary' : 'font-semibold text-text')}>{note.title}</span>
      {note.body && <span className="block text-text-secondary">{note.body}</span>}
      <time dateTime={note.created_at} className="block text-[12px] text-text-faint">
        {timeAgo(note.created_at, i18n.language)}
      </time>
    </span>
  );

  return (
    <>
      <Button
        ref={anchor}
        variant="ghost"
        size="sm"
        iconOnly
        className="relative"
        aria-label={t('alerts.bell', { count })}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className={cn(
              'absolute -end-1 -top-1 min-w-[18px] rounded-pill px-[5px] text-center text-[11px] font-bold leading-[18px] text-on-primary tabular-nums',
              urgent ? 'bg-danger' : 'bg-primary'
            )}
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('alerts.title')} placement="bottom" className="w-[min(380px,calc(100vw-24px))] p-0">
        <div className="space-y-0">
          <section aria-labelledby="bell-notifications">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-ds-2 border-b border-border bg-surface px-ds-4 py-ds-3">
              <div className="min-w-0">
                <h2 id="bell-notifications" className="text-md font-semibold text-text">{t('notifications.title')}</h2>
                {unread > 0 && <span dir="auto" className="mt-1 inline-flex rounded-pill bg-surface-subtle px-ds-2 py-0.5 text-xs font-medium text-text-secondary">{unreadLabel}</span>}
              </div>
              {unread > 0 && (
                <Button variant="ghost" size="sm" className="shrink-0" onClick={() => void markAllRead()}>
                  {t('notifications.mark_all_read')}
                </Button>
              )}
            </div>
            {notes.length === 0 ? (
              <p className="px-ds-4 py-ds-4 text-sm text-text-secondary">{t('notifications.empty')}</p>
            ) : (
              <ul className="divide-y divide-border px-ds-2 py-ds-1">
                {notes.map((note) => (
                  <RecordListItem key={note.id} data-testid={`notification-${note.id}`} data-read={note.is_read} className="flex items-start gap-ds-1 py-ds-1">
                    {!note.is_read && <span aria-hidden="true" className="mt-ds-3 h-2 w-2 shrink-0 rounded-pill bg-primary" />}
                    {note.action_url ? (
                      <Link data-row-details
                        to={note.action_url}
                        onClick={() => {
                          void markRead(note);
                          setOpen(false);
                        }}
                        className={cn(LINK_ROW, 'min-w-0 flex-1')}
                      >
                        {noteText(note)}
                      </Link>
                    ) : (
                      <div className={cn(ROW, 'min-w-0 flex-1')}>{noteText(note)}</div>
                    )}
                    {!note.is_read && (
                      <Button variant="ghost" size="sm" iconOnly aria-label={t('notifications.mark_read_named', { title: note.title })} onClick={() => void markRead(note)}>
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </RecordListItem>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="bell-alerts" className="border-t border-border bg-surface-subtle/40">
            <h2 id="bell-alerts" className="px-ds-4 pb-ds-2 pt-ds-3 text-xs font-semibold uppercase tracking-wide text-text-secondary">{t('alerts.title')}</h2>
            {items.length === 0 ? (
              <p className="px-ds-4 pb-ds-3 text-sm text-text-secondary">{t('alerts.empty')}</p>
            ) : (
              <ul className="space-y-0.5 px-ds-2 pb-ds-2">
                {items.map((item, index) => {
                  const Icon = ICONS[item.kind] ?? Bell;
                  if (item.kind === 'announcement') {
                    return (
                      <li key={`announcement-${item.id}`} data-testid={`announcement-${item.id}`} data-severity={item.severity} className="flex items-start gap-ds-1">
                        <div className={cn(ROW, 'min-w-0 flex-1')}>
                          <Icon className={cn('mt-[2px] h-4 w-4 shrink-0', SEVERITY_TEXT[item.severity])} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="sr-only">{t(`alerts.severity.${item.severity}`)}: </span>
                            <span className="block font-semibold text-text">{item.title}</span>
                            {item.body && <span className="block text-text-secondary">{item.body}</span>}
                          </span>
                        </div>
                        {item.dismissible && (
                          <Button variant="ghost" size="sm" iconOnly aria-label={t('alerts.dismiss_named', { title: item.title })} onClick={() => void dismissAnnouncement(item)}>
                            <X className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                      </li>
                    );
                  }
                  return (
                    <RecordListItem key={`${item.kind}-${item.link}-${index}`}>
                      <Link data-row-details to={item.link} data-severity={item.severity} onClick={() => setOpen(false)} className={LINK_ROW}>
                        <Icon className={cn('mt-[2px] h-4 w-4 shrink-0', SEVERITY_TEXT[item.severity])} aria-hidden="true" />
                        <span>
                          <span className="sr-only">{t(`alerts.severity.${item.severity}`)}: </span>
                          {textOf(item)}
                        </span>
                      </Link>
                    </RecordListItem>
                  );
                })}
              </ul>
            )}
            {alertCount > items.length && <p className="px-ds-4 pb-ds-3 text-sm text-text-faint">{t('alerts.more', { count: alertCount - items.length })}</p>}
          </section>
        </div>
      </Popover>
    </>
  );
}
