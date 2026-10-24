import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronDown, Wallet } from 'lucide-react';
import * as reportsApi from '../../api/reports';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { usePermissions } from '../../hooks/usePermissions';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { clockTime, formatNumber } from '../reports/format';
import { GeneratedAt } from '../reports/GeneratedAt';
import { reportScopeOf } from '../reports/reportTabs';
import { useReport } from '../reports/useReport';
import { Alert, Button, Card, Skeleton, buttonClassName, cn } from '../ui';

export interface TodayAtAGlanceProps {
  /** The board's day (`YYYY-MM-DD`). */
  date: string;
  /**
   * Changes whenever the waiting list loaded (its last refresh) — the figures reload with it, so both always describe
   * the same appointments (FR-002, FR-007). `null` while the list's first load is still on its way.
   */
  reloadKey: unknown;
}

/** Where an appointment stands in the day: the progress bar's segments and the matching dots on the tiles. */
type Stage = 'completed' | 'in_chair' | 'waiting' | 'awaiting_payment' | 'to_come' | 'no_show' | 'cancelled';

const STAGE_TONE: Record<Stage, string> = {
  completed: 'bg-success',
  in_chair: 'bg-primary',
  waiting: 'bg-warning',
  // 039 (MVP v1.35 §8 rule 22): at the desk, paying — a tone of its own between arriving and waiting.
  awaiting_payment: 'bg-chart-2',
  to_come: 'bg-info',
  no_show: 'bg-danger',
  cancelled: 'bg-text-faint',
};

interface Figure {
  key: string;
  label: string;
  value: string;
  /** Nothing to report: the number is shown quietly so the figures that matter stand out. */
  zero?: boolean;
  /** A second number in the same tile (new consultations / follow-ups). */
  pair?: { label: string; value: string }[];
  hint?: string;
  /** Where the figure leads (one click — FR-006); no link when the reader may not open it. */
  to?: string | null;
  /** The headline tile of its row (a tinted background, as 021's *Booked*). */
  lead?: boolean;
  /** The figure's stage: a dot in the colour of its segment of the day's bar. */
  stage?: Stage;
}

const TODAY = '/today';
const reportOf = (tab: string, today = true) => `/reports?tab=${tab}${today ? '&period=today' : ''}`;

/** 039: patients paying at the desk (0 on an answer from before 039). */
const awaitingOf = (a: NonNullable<reportsApi.DashboardAnswer['appointments']>) => a.awaiting_payment ?? 0;

const linkClass = 'transition-colors hover:border-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const tileClass = (lead?: boolean, linked?: boolean) =>
  cn(
    'flex h-full min-w-0 flex-col gap-ds-1 rounded-md border border-border px-ds-4 py-ds-3 text-start',
    lead ? 'bg-table-header' : 'bg-surface-subtle',
    linked && linkClass
  );

// Quieter than a figure that matters, still legible (the Arabic ٠ is a small dot).
const numberClass = (zero?: boolean) => cn('tabular-nums', zero ? 'text-text-secondary' : 'text-text');

const Dot = ({ stage }: { stage: Stage }) => <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-pill', STAGE_TONE[stage])} />;

/** One figure: its label, its number(s) and hint; a real link when it leads somewhere. */
const Tile = ({ figure }: { figure: Figure }) => {
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-ds-2 text-sm text-text-secondary">
        {figure.stage && <Dot stage={figure.stage} />}
        <span className="truncate">{figure.label}</span>
      </span>
      {figure.pair ? (
        <span className="flex flex-wrap items-baseline gap-x-ds-3">
          {figure.pair.map((part) => (
            <span key={part.label} className="inline-flex items-baseline gap-ds-1">
              <span className={cn('text-h2', numberClass(figure.zero))}>{part.value}</span>
              <span className="text-sm text-text-faint">{part.label}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className={cn('block text-h2', numberClass(figure.zero))}>{figure.value}</span>
      )}
      {figure.hint && <span className="block truncate text-sm text-text-faint">{figure.hint}</span>}
    </>
  );
  return (
    <li className="min-w-0" data-testid={`glance-${figure.key}`} data-zero={figure.zero || undefined}>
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
 * The day in one bar: done, in the chair, waiting, still to come, then the no-shows and cancellations. The numbers are
 * the tiles' text — the bar only shows the proportions, so it is hidden from screen readers.
 */
const DayBar = ({ parts, total }: { parts: { stage: Stage; value: number }[]; total: number }) => (
  <div aria-hidden="true" data-testid="glance-progress" className="flex h-2 w-full gap-ds-1 overflow-hidden rounded-pill bg-surface-subtle">
    {parts
      .filter((part) => part.value > 0)
      .map((part) => (
        <span key={part.stage} className={cn('h-full rounded-pill', STAGE_TONE[part.stage])} style={{ width: `${(part.value / total) * 100}%` }} />
      ))}
  </div>
);

interface SectionProps {
  id: string;
  icon: ReactNode;
  title: string;
  className?: string;
  children: ReactNode;
}

const Section = ({ id, icon, title, className, children }: SectionProps) => (
  <section aria-labelledby={id} className={cn('min-w-0 space-y-ds-3', className)}>
    <h3 id={id} className="flex items-center gap-ds-2 text-sm font-semibold text-text-secondary">
      {icon}
      {title}
    </h3>
    {children}
  </section>
);

/**
 * 025 US1 (FR-001–FR-003, FR-006, FR-007; MVP v1.20 §15 rule 2; contracts/ui.md *TodayAtAGlance*): the day of the
 * branch in one card — the §15 figures and 021's (in chair, new consultations, follow-ups), so no figure shows twice —
 * replacing 021's statistics card for Reports Read holders. Every figure opens what is behind it in one click; the card
 * reloads with the waiting list and on *Refresh* (recomputed on the server), says when its figures were worked out and
 * keeps the last figures with a notice when a reload fails. A doctor (`summary`) sees *My day at a glance*: their own
 * appointments and attributed money, without the insurers' figures.
 *
 * Live walk 2026-10-21 (owner's request): a full-width row — the appointments beside the money, under visible headings —
 * instead of a tall column of look-alike tiles beside two short cards; the headline says how many appointments are still
 * to come over a bar of the day's progress; a zero is shown quietly (the Arabic ٠ is a dot), and an empty day says so
 * with a way to book.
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
  const bodyId = useId();

  const title = t(own ? 'dashboard.glance.title_own' : 'dashboard.glance.title');
  const count = (n: number) => formatNumber(n, language, 0);
  const money = (amount: string) => formatMoney(amount, data?.currency ?? 'SAR', language);
  const readsInvoices = can('invoices', 'read');

  const statusFigures = (a: NonNullable<reportsApi.DashboardAnswer['appointments']>): Figure[] => [
    {
      key: 'next_hour',
      label: t('dashboard.glance.next_hour'),
      value: a.upcoming_next_hour === null ? '—' : count(a.upcoming_next_hour),
      zero: !a.upcoming_next_hour,
      to: TODAY,
    },
    // 039 (MVP v1.35 §8 rule 22): patients paying at the desk — a tile only while there are some, as the board's group.
    ...(awaitingOf(a) > 0
      ? [{ key: 'awaiting_payment', label: t('dashboard.glance.awaiting_payment'), value: count(awaitingOf(a)), to: TODAY, stage: 'awaiting_payment' as const }]
      : []),
    { key: 'waiting', label: t('dashboard.glance.waiting'), value: count(a.waiting), zero: a.waiting === 0, to: TODAY, stage: 'waiting' },
    { key: 'in_chair', label: t('dashboard.glance.in_chair'), value: count(a.in_chair), zero: a.in_chair === 0, to: TODAY, stage: 'in_chair' },
    { key: 'completed', label: t('dashboard.glance.completed'), value: count(a.completed), zero: a.completed === 0, to: TODAY, stage: 'completed' },
    // US1 scenario 6: straight to the appointment report's no-show list (`AppointmentsTab` scrolls to its anchor).
    { key: 'no_show', label: t('dashboard.glance.no_show'), value: count(a.no_show), zero: a.no_show === 0, to: `${reportOf('appointments')}#no-shows`, stage: 'no_show' },
    { key: 'cancelled', label: t('dashboard.glance.cancelled'), value: count(a.cancelled), zero: a.cancelled === 0, to: reportOf('appointments'), stage: 'cancelled' },
    {
      key: 'visit_types',
      label: t('dashboard.glance.visit_types'),
      value: `${count(a.new_consultations)} · ${count(a.follow_ups)}`,
      zero: a.new_consultations + a.follow_ups === 0,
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
        zero: Number(m.revenue_today.total) === 0,
        hint: insurers > 0 ? t('dashboard.glance.from_insurers', { amount: money(m.revenue_today.insurers ?? '0') }) : undefined,
        to: reportOf('revenue'),
        lead: true,
      },
      {
        key: 'outstanding',
        label: t('dashboard.glance.outstanding'),
        value: money(m.outstanding),
        zero: Number(m.outstanding) === 0,
        hint: overdue > 0 ? t('dashboard.glance.overdue_hint', { amount: money(m.overdue) }) : undefined,
        // The doctor has no outstanding list (rule 3): their own income page instead.
        to: own ? (readsInvoices ? '/billing/income' : null) : reportOf('outstanding', false),
      },
    ];
    if (!own && m.insurers_owe !== null) {
      list.push({
        key: 'insurers_owe',
        label: t('dashboard.glance.insurers_owe'),
        value: money(m.insurers_owe),
        zero: Number(m.insurers_owe) === 0,
        to: readsInvoices ? '/billing/receivables' : null,
      });
    }
    return list;
  };

  const appointmentsBlock = (a: NonNullable<reportsApi.DashboardAnswer['appointments']>) => {
    // Booked and not arrived yet: what stands once the cancelled, the arrived (039: those paying at the desk too) and the closed
    // ones are taken out.
    const toCome = Math.max(0, a.total - a.cancelled - awaitingOf(a) - a.waiting - a.in_chair - a.completed - a.no_show);
    const parts: { stage: Stage; value: number }[] = [
      { stage: 'completed', value: a.completed },
      { stage: 'in_chair', value: a.in_chair },
      { stage: 'waiting', value: a.waiting },
      { stage: 'awaiting_payment', value: awaitingOf(a) },
      { stage: 'to_come', value: toCome },
      { stage: 'no_show', value: a.no_show },
      { stage: 'cancelled', value: a.cancelled },
    ];
    return (
      <>
        {a.total === 0 ? (
          // An empty day: one line and the way to book, in place of a headline zero and an empty bar.
          <div
            data-testid="glance-appointments"
            data-zero="true"
            className="flex flex-wrap items-center justify-between gap-ds-3 rounded-md border border-border bg-table-header px-ds-4 py-ds-3"
          >
            <span className="text-md text-text-secondary">{t('dashboard.glance.empty_day')}</span>
            {can('appointments', 'create') && (
              <Link to="/appointments" className={buttonClassName({ variant: 'secondary', size: 'sm' })}>
                {t('dashboard.glance.book')}
              </Link>
            )}
          </div>
        ) : (
          <div data-testid="glance-appointments" className="space-y-ds-2">
            <Link to={TODAY} className={cn('flex flex-wrap items-baseline gap-x-ds-3 gap-y-ds-1 rounded-md border border-border bg-table-header px-ds-4 py-ds-3', linkClass)}>
              <span className="text-h1 tabular-nums text-text">{count(a.total)}</span>
              <span className="text-md text-text">{t('dashboard.glance.appointments')}</span>
              {toCome > 0 && (
                <span className="inline-flex items-center gap-ds-2 text-sm text-text-secondary">
                  <Dot stage="to_come" />
                  {t('dashboard.glance.to_come_hint', { count: toCome, value: count(toCome) })}
                </span>
              )}
              {a.rescheduled > 0 && (
                <span className="text-sm text-text-faint">{t('dashboard.glance.rescheduled_hint', { count: a.rescheduled, value: count(a.rescheduled) })}</span>
              )}
            </Link>
            <DayBar parts={parts} total={a.total} />
          </div>
        )}
        <ul className="grid grid-cols-2 gap-ds-3 sm:grid-cols-4">
          {statusFigures(a).map((figure) => (
            <Tile key={figure.key} figure={figure} />
          ))}
          {data?.patients && (
            <Tile
              figure={{
                key: 'new_patients',
                label: t('dashboard.glance.new_patients'),
                value: count(data.patients.new_today),
                zero: data.patients.new_today === 0,
                to: reportOf('patients'),
              }}
            />
          )}
        </ul>
      </>
    );
  };

  const failedText = report.error
    ? data
      ? t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })
      : t('dashboard.glance.load_failed')
    : null;

  const moneyList = data ? moneyFigures(data.money) : [];

  // Reception notes N10/N15/N17 (2026-10-21/22): on a short screen (a 1366×768 laptop) the figures start folded to one line,
  // so the waiting room below shows without scrolling; *Show details* opens the full card, which a tall screen shows at once.
  const roomy = useMediaQuery('(min-height: 900px)');
  const [unfolded, setUnfolded] = useState<boolean | null>(null);
  const expanded = unfolded ?? roomy;
  const summary = (d: reportsApi.DashboardAnswer) =>
    [
      ...(d.appointments
        ? [
            { key: 'appointments', label: t('dashboard.glance.appointments'), value: count(d.appointments.total) },
            { key: 'waiting', label: t('dashboard.glance.waiting'), value: count(d.appointments.waiting) },
            { key: 'in_chair', label: t('dashboard.glance.in_chair'), value: count(d.appointments.in_chair) },
            { key: 'completed', label: t('dashboard.glance.completed'), value: count(d.appointments.completed) },
          ]
        : []),
      ...moneyList.map((figure) => ({ key: figure.key, label: figure.label, value: figure.value })),
    ];

  return (
    <Card
      title={title}
      aria-label={title}
      className="min-w-0"
      actions={
        <>
          {data && (
            <Button variant="ghost" size="sm" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setUnfolded(!expanded)}>
              <ChevronDown className={cn('h-4 w-4 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
              {expanded ? t('dashboard.glance.hide_details') : t('dashboard.glance.show_details')}
            </Button>
          )}
          <GeneratedAt
            generatedAt={data?.generated_at}
            onRefresh={reloadKey === null ? null : () => report.refresh(true)}
            refreshing={report.loading && data !== null}
          />
        </>
      }
    >
      {failedText && (
        <Alert variant="warning" className="mb-ds-3">
          {failedText}
        </Alert>
      )}
      {data && !expanded ? (
        <ul id={bodyId} data-testid="glance-summary" className="flex flex-wrap gap-x-ds-5 gap-y-ds-1 text-md">
          {summary(data).map((part) => (
            <li key={part.key} className="inline-flex items-baseline gap-ds-1">
              <span className="text-text-secondary">{part.label}</span>
              <span className="font-semibold tabular-nums text-text">{part.value}</span>
            </li>
          ))}
        </ul>
      ) : data ? (
        <div id={bodyId} className="grid grid-cols-1 gap-ds-5 xl:grid-cols-3">
          {data.appointments && (
            <Section
              id="glance-appointments-heading"
              icon={<CalendarDays className="h-4 w-4" aria-hidden="true" />}
              title={t('dashboard.glance.appointments_section')}
              className="xl:col-span-2"
            >
              {appointmentsBlock(data.appointments)}
            </Section>
          )}
          <Section
            id="glance-money-heading"
            icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
            title={t('dashboard.glance.money_section')}
            className={data.appointments ? undefined : 'xl:col-span-3'}
          >
            <ul className={cn('grid grid-cols-1 gap-ds-3', moneyList.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2', data.appointments && 'xl:grid-cols-1')}>
              {moneyList.map((figure) => (
                <Tile key={figure.key} figure={figure} />
              ))}
            </ul>
          </Section>
        </div>
      ) : (
        !report.error && (
          <div className="space-y-ds-2">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )
      )}
    </Card>
  );
}

export default TodayAtAGlance;
