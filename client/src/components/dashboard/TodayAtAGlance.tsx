import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as reportsApi from '../../api/reports';
import { usePermissions } from '../../hooks/usePermissions';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { clockTime, formatNumber } from '../reports/format';
import { GeneratedAt } from '../reports/GeneratedAt';
import { reportScopeOf } from '../reports/reportTabs';
import { useReport } from '../reports/useReport';
import { Alert, Card, Skeleton, cn } from '../ui';

export interface TodayAtAGlanceProps {
  /** The board's day (`YYYY-MM-DD`). */
  date: string;
  /**
   * Changes whenever the waiting list loaded (its last refresh) — the figures reload with it, so both always describe
   * the same appointments (FR-002, FR-007). `null` while the list's first load is still on its way.
   */
  reloadKey: unknown;
}

interface Figure {
  key: string;
  label: string;
  value: string;
  /** A second number in the same tile (new consultations / follow-ups). */
  pair?: { label: string; value: string }[];
  hint?: string;
  /** Where the figure leads (one click — FR-006); no link when the reader may not open it. */
  to?: string | null;
  /** The headline tile of its row (a tinted background, as 021's *Booked*). */
  lead?: boolean;
}

const TODAY = '/today';
const reportOf = (tab: string, today = true) => `/reports?tab=${tab}${today ? '&period=today' : ''}`;

const tileClass = (lead?: boolean, linked?: boolean) =>
  cn(
    'block min-w-0 rounded-sm border border-border px-ds-3 py-ds-2 text-start',
    lead ? 'bg-table-header' : 'bg-surface-subtle',
    linked && 'transition-colors hover:border-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  );

/** One figure: its label, its number(s) and hint; a real link when it leads somewhere. */
const Tile = ({ figure }: { figure: Figure }) => {
  const body = (
    <>
      <span className="block truncate text-sm text-text-secondary">{figure.label}</span>
      {figure.pair ? (
        <span className="flex flex-wrap items-baseline gap-x-ds-3">
          {figure.pair.map((part) => (
            <span key={part.label} className="inline-flex items-baseline gap-ds-1">
              <span className="text-h3 tabular-nums text-text">{part.value}</span>
              <span className="text-xs text-text-faint">{part.label}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="block text-h3 tabular-nums text-text">{figure.value}</span>
      )}
      {figure.hint && <span className="block truncate text-xs text-text-faint">{figure.hint}</span>}
    </>
  );
  return (
    <li className="min-w-0" data-testid={`glance-${figure.key}`}>
      {figure.to ? (
        <Link to={figure.to} className={tileClass(figure.lead, true)}>
          {body}
        </Link>
      ) : (
        <div className={tileClass(figure.lead)}>{body}</div>
      )}
    </li>
  );
};

/**
 * 025 US1 (FR-001–FR-003, FR-006, FR-007; MVP v1.20 §15 rule 2; contracts/ui.md *TodayAtAGlance*): the day of the
 * branch in one card — the §15 figures and 021's (in chair, new consultations, follow-ups), so no figure shows twice —
 * replacing 021's statistics card for Reports Read holders. Every figure opens what is behind it in one click; the card
 * reloads with the waiting list and on *Refresh* (recomputed on the server), says when its figures were worked out and
 * keeps the last figures with a notice when a reload fails. A doctor (`summary`) sees *My day at a glance*: their own
 * appointments and attributed money, without the insurers' figures.
 */
export function TodayAtAGlance({ date, reloadKey }: TodayAtAGlanceProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const formatTime = useFormatTime();
  const { can, scopeOf } = usePermissions();
  const scope = reportScopeOf(scopeOf('reports', 'read')) ?? 'summary';
  const own = scope === 'summary';
  const report = useReport((fresh) => reportsApi.dashboard({ date, fresh }), [date, reloadKey], { enabled: reloadKey !== null });
  const data = report.data;

  const title = t(own ? 'dashboard.glance.title_own' : 'dashboard.glance.title');
  const count = (n: number) => formatNumber(n, language, 0);
  const money = (amount: string) => formatMoney(amount, data?.currency ?? 'SAR', language);
  const readsInvoices = can('invoices', 'read');

  const appointmentFigures = (a: NonNullable<reportsApi.DashboardAnswer['appointments']>): Figure[] => [
    {
      key: 'appointments',
      label: t('dashboard.glance.appointments'),
      value: count(a.total),
      hint: a.rescheduled > 0 ? t('dashboard.glance.rescheduled_hint', { count: a.rescheduled, value: count(a.rescheduled) }) : undefined,
      to: TODAY,
      lead: true,
    },
    { key: 'next_hour', label: t('dashboard.glance.next_hour'), value: a.upcoming_next_hour === null ? '—' : count(a.upcoming_next_hour), to: TODAY },
    { key: 'waiting', label: t('dashboard.glance.waiting'), value: count(a.waiting), to: TODAY },
    { key: 'in_chair', label: t('dashboard.glance.in_chair'), value: count(a.in_chair), to: TODAY },
    { key: 'completed', label: t('dashboard.glance.completed'), value: count(a.completed), to: TODAY },
    { key: 'cancelled', label: t('dashboard.glance.cancelled'), value: count(a.cancelled), to: reportOf('appointments') },
    // US1 scenario 6: straight to the appointment report's no-show list (`AppointmentsTab` scrolls to its anchor).
    { key: 'no_show', label: t('dashboard.glance.no_show'), value: count(a.no_show), to: `${reportOf('appointments')}#no-shows` },
    {
      key: 'visit_types',
      label: t('dashboard.glance.visit_types'),
      value: `${count(a.new_consultations)} · ${count(a.follow_ups)}`,
      pair: [
        { label: t('dashboard.glance.new_consultations'), value: count(a.new_consultations) },
        { label: t('dashboard.glance.follow_ups'), value: count(a.follow_ups) },
      ],
      to: TODAY,
    },
  ];

  const moneyFigures = (m: reportsApi.DashboardAnswer['money']): Figure[] => {
    const insurers = Number(m.revenue_today.insurers ?? 0);
    const overdue = Number(m.overdue);
    const list: Figure[] = [
      {
        key: 'revenue_today',
        label: t('dashboard.glance.revenue_today'),
        value: money(m.revenue_today.total),
        hint: insurers > 0 ? t('dashboard.glance.from_insurers', { amount: money(m.revenue_today.insurers ?? '0') }) : undefined,
        to: reportOf('revenue'),
        lead: true,
      },
      {
        key: 'outstanding',
        label: t('dashboard.glance.outstanding'),
        value: money(m.outstanding),
        hint: overdue > 0 ? t('dashboard.glance.overdue_hint', { amount: money(m.overdue) }) : undefined,
        // The doctor has no outstanding list (rule 3): their own income page instead.
        to: own ? (readsInvoices ? '/billing/income' : null) : reportOf('outstanding', false),
      },
    ];
    if (!own && m.insurers_owe !== null) {
      list.push({ key: 'insurers_owe', label: t('dashboard.glance.insurers_owe'), value: money(m.insurers_owe), to: readsInvoices ? '/billing/receivables' : null });
    }
    return list;
  };

  const failedText = report.error
    ? data
      ? t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })
      : t('dashboard.glance.load_failed')
    : null;

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      {failedText && (
        <Alert variant="warning" className="mb-ds-3">
          {failedText}
        </Alert>
      )}
      {data ? (
        <div className="space-y-ds-3">
          {data.appointments && (
            <ul className="grid grid-cols-2 gap-ds-2 sm:grid-cols-4 lg:grid-cols-2" aria-label={t('dashboard.glance.appointments_section')}>
              {appointmentFigures(data.appointments).map((figure) => (
                <Tile key={figure.key} figure={figure} />
              ))}
              {data.patients && (
                <Tile figure={{ key: 'new_patients', label: t('dashboard.glance.new_patients'), value: count(data.patients.new_today), to: reportOf('patients') }} />
              )}
            </ul>
          )}
          <ul className="grid grid-cols-1 gap-ds-2 sm:grid-cols-3 lg:grid-cols-1" aria-label={t('dashboard.glance.money_section')}>
            {moneyFigures(data.money).map((figure) => (
              <Tile key={figure.key} figure={figure} />
            ))}
          </ul>
        </div>
      ) : (
        !report.error && (
          <div className="space-y-ds-2">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )
      )}
      <GeneratedAt
        className="mt-ds-3 justify-end"
        generatedAt={data?.generated_at}
        onRefresh={reloadKey === null ? null : () => report.refresh(true)}
        refreshing={report.loading && data !== null}
      />
    </Card>
  );
}

export default TodayAtAGlance;
