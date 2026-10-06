import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Bell, CalendarCheck, Clock, RotateCcw, ShieldAlert, type LucideIcon } from 'lucide-react';
import { alertsApi, type AlertItem, type Alerts, type AlertSeverity } from '../api/alerts';
import { POLL_INTERVAL_MS } from '../components/appointments/todayGroups';
import { Button, Popover, cn } from '../components/ui';

const ICONS: Record<string, LucideIcon> = {
  waiting: Clock,
  follow_up_due: CalendarCheck,
  recall_due: RotateCcw,
  coverage_expired: ShieldAlert,
  coverage_expiring: ShieldAlert,
};

const SEVERITY_TEXT: Record<AlertSeverity, string> = { info: 'text-info', warning: 'text-warning', danger: 'text-danger' };

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * 021 US17 (FR-110, MVP v1.16 §6 rule 12, research R32): the bell — the number of alerts worked out by the server from
 * the caller's own data, and the list, each alert a link to its source. Polled with the Today board (every 30 s while
 * the tab is visible) and again when opened; a failed poll keeps the last list.
 */
export default function AlertsBell() {
  const { t, i18n } = useTranslation();
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const next = await alertsApi.list();
      if (seq === sequence.current) setAlerts(next);
    } catch {
      // keep the last list; the next poll tries again
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (visible()) void load();
    }, POLL_INTERVAL_MS);
    const onVisibility = () => {
      if (visible()) void load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const arabic = i18n.language.startsWith('ar');
  const formatDate = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(arabic ? 'ar-SA' : 'en-GB', { timeZone: 'UTC', dateStyle: 'medium' });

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

  const count = alerts?.count ?? 0;
  const items = alerts?.items ?? [];
  const urgent = items.some((item) => item.severity !== 'info');

  const toggle = () => {
    if (!open) void load();
    setOpen(!open);
  };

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
              'absolute -end-1 -top-1 min-w-[18px] rounded-pill px-[5px] text-center text-[11px] font-bold leading-[18px] text-white tabular-nums',
              urgent ? 'bg-danger' : 'bg-primary'
            )}
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('alerts.title')} placement="bottom" className="w-[340px]">
        <h2 className="mb-ds-2 px-ds-1 text-md font-semibold text-text">{t('alerts.title')}</h2>
        {items.length === 0 ? (
          <p className="px-ds-1 pb-ds-1 text-sm text-text-secondary">{t('alerts.empty')}</p>
        ) : (
          <ul className="space-y-ds-1">
            {items.map((item, index) => {
              const Icon = ICONS[item.kind] ?? Bell;
              return (
                <li key={`${item.kind}-${item.link}-${index}`}>
                  <Link
                    to={item.link}
                    data-severity={item.severity}
                    onClick={() => setOpen(false)}
                    className="flex items-start gap-ds-2 rounded-sm px-ds-2 py-ds-2 text-sm text-text transition-colors duration-base ease-ds hover:bg-sidebar-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Icon className={cn('mt-[2px] h-4 w-4 shrink-0', SEVERITY_TEXT[item.severity])} aria-hidden="true" />
                    <span>
                      <span className="sr-only">{t(`alerts.severity.${item.severity}`)}: </span>
                      {textOf(item)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {count > items.length && <p className="mt-ds-2 px-ds-1 text-sm text-text-faint">{t('alerts.more', { count: count - items.length })}</p>}
      </Popover>
    </>
  );
}
