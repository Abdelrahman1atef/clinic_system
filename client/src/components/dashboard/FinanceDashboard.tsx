import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChartColumn, Coins, HandCoins, Landmark, Receipt, Wallet } from 'lucide-react';
import * as reportsApi from '../../api/reports';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { clockTime, formatPercent } from '../reports/format';
import { GeneratedAt } from '../reports/GeneratedAt';
import { ReportTotals, type ReportTotalItem } from '../reports/ReportTotals';
import { reportScopeOf } from '../reports/reportTabs';
import { useReport } from '../reports/useReport';
import { Alert, PageHeader, Skeleton } from '../ui';
import { useDashboardHeading } from './dashboardHeading';
import { QuickLinks, type QuickLink } from './QuickLinks';

/** The figures reload once a minute (FR-007), as the clinic dashboard's do with the waiting list. */
export const FINANCE_RELOAD_MS = 60_000;

const REVENUE_TODAY = '/reports?tab=revenue&period=today';
const REVENUE_MONTH = '/reports?tab=revenue&period=this_month';

/**
 * 025 US6 (FR-004, FR-006, FR-007; MVP v1.20 §15 rule 2; research R11; contracts/ui.md *FinanceDashboard*): the home
 * page of a Reports Read holder who does not read appointments (the accountant) — the money of the day and the month
 * instead of placeholder figures: today's revenue (with its insurers' part), month-to-date net billed and collected with
 * the collection ratio, outstanding with the overdue part, and what the insurers owe — each a link to the report or page
 * behind it — then the pages the accounts desk opens most. The user's branch; reloaded every minute and on *Refresh*.
 */
export function FinanceDashboard() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const formatTime = useFormatTime();
  const { can, canFully, scopeOf } = usePermissions();
  const own = (reportScopeOf(scopeOf('reports', 'read')) ?? 'summary') === 'summary';
  // The clinic's day when the page opened (as the clinic dashboard).
  const [date] = useState(localToday);
  const heading = useDashboardHeading(date);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), FINANCE_RELOAD_MS);
    return () => window.clearInterval(timer);
  }, []);
  const report = useReport((fresh) => reportsApi.dashboard({ date, fresh }), [date, tick]);
  const data = report.data;

  const money = (amount: string) => formatMoney(amount, data?.currency ?? 'SAR', language);
  const readsInvoices = can('invoices', 'read');
  // 050 (MVP v1.48 §20): provider income and the insurer receivables are Income Read (was Invoices Read).
  const readsIncome = can('income', 'read');

  const items = (m: reportsApi.DashboardAnswer['money']): ReportTotalItem[] => {
    const insurers = Number(m.revenue_today.insurers ?? 0);
    const list: ReportTotalItem[] = [
      {
        key: 'revenue_today',
        label: t('dashboard.glance.revenue_today'),
        value: money(m.revenue_today.total),
        hint: insurers > 0 ? t('dashboard.glance.from_insurers', { amount: money(m.revenue_today.insurers ?? '0') }) : undefined,
        icon: <Wallet />,
        to: REVENUE_TODAY,
      },
      { key: 'mtd_net_billed', label: t('dashboard.finance.mtd_net_billed'), value: money(m.month_to_date.net_billed), icon: <Receipt />, to: REVENUE_MONTH },
      {
        key: 'mtd_collected',
        label: t('dashboard.finance.mtd_collected'),
        value: money(m.month_to_date.collected),
        hint: t('dashboard.finance.collection_ratio', { ratio: formatPercent(m.month_to_date.collection_ratio, language) }),
        icon: <Coins />,
        to: REVENUE_MONTH,
      },
      {
        key: 'outstanding',
        label: t('dashboard.glance.outstanding'),
        value: money(m.outstanding),
        hint: Number(m.overdue) > 0 ? t('dashboard.glance.overdue_hint', { amount: money(m.overdue) }) : undefined,
        icon: <AlertTriangle />,
        // A summary holder has no outstanding list (rule 3): their own income page instead.
        to: own ? (readsIncome ? '/billing/income' : undefined) : '/reports?tab=outstanding',
      },
    ];
    if (m.insurers_owe !== null) {
      list.push({ key: 'insurers_owe', label: t('dashboard.glance.insurers_owe'), value: money(m.insurers_owe), icon: <Landmark />, to: readsIncome ? '/billing/receivables' : undefined });
    }
    return list;
  };

  const links: QuickLink[] = [
    { to: '/reports', labelKey: 'nav.reports', icon: ChartColumn },
    // 050 (§12 rule 37): the whole day's cash for a full Payments Read; one's own collections below it.
    ...(canFully('payments', 'read')
      ? [{ to: '/billing/cash-summary', labelKey: 'nav.cash_summary', icon: Coins }]
      : can('payments', 'read')
        ? [{ to: '/billing/collections', labelKey: 'nav.my_collections', icon: HandCoins }]
        : []),
    ...(readsInvoices ? [{ to: '/billing/invoices', labelKey: 'nav.invoices', icon: Receipt }] : []),
    ...(readsIncome ? [{ to: '/billing/receivables', labelKey: 'nav.receivables', icon: Landmark }] : []),
  ];

  const failedText = report.error
    ? data
      ? t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })
      : t('dashboard.glance.load_failed')
    : null;

  return (
    <div data-testid="finance-dashboard" className="space-y-ds-5">
      <PageHeader
        title={heading.title}
        subtitle={heading.subtitle}
        icon={<Wallet />}
        actions={<GeneratedAt generatedAt={data?.generated_at} onRefresh={() => report.refresh(true)} refreshing={report.loading && data !== null} />}
      />
      {failedText && <Alert variant="warning">{failedText}</Alert>}
      <section aria-label={t('dashboard.finance.figures')}>
        {data ? <ReportTotals items={items(data.money)} comparison={null} /> : !report.error && <Skeleton variant="block" />}
      </section>
      <QuickLinks title={t('dashboard.finance.quick_links')} links={links} />
    </div>
  );
}

export default FinanceDashboard;
