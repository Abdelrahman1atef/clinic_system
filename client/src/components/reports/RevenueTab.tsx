import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Inbox } from 'lucide-react';
import * as reportsApi from '../../api/reports';
import { usePermissions } from '../../hooks/usePermissions';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { personName } from '../billing/status';
import {
  Alert, BarChart, Button, Card, SegmentedControl, Skeleton, Table, TableBody, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../ui';
import { CsvButton } from './CsvButton';
import { bucketLabel, clockTime, formatPercent } from './format';
import { periodLabel } from './periods';
import { ReportTotals } from './ReportTotals';
import type { ReportTabFilters, ReportTabProps } from './reportTabs';
import { useFirstView } from './useFirstView';
import { useReport } from './useReport';

/** The query of every revenue request: the page's filters without the empty ones. */
const paramsOf = (filters: ReportTabFilters) => ({
  from: filters.from,
  to: filters.to,
  branch_id: filters.branch_id ?? undefined,
  provider_id: filters.provider_id ?? undefined,
});

/** The filters as the dependency list of a report request (compared by value). */
const depsOf = (filters: ReportTabFilters) => [filters.from, filters.to, filters.group_by, filters.branch_id, filters.provider_id];

/** A table's CSV: the same filters as the screen (rule 15). */
const csvParamsOf = (filters: ReportTabFilters) => ({ ...paramsOf(filters), group_by: filters.group_by });

type Register = (key: string, refresh: ((fresh?: boolean) => void) | null) => void;

const useMoney = () => {
  const { i18n } = useTranslation();
  return useCallback((amount: string | number, currency: string | undefined) => formatMoney(amount, currency ?? 'SAR', i18n.language), [i18n.language]);
};

/** A reconciling row (*Not linked*, *Insurance companies*, reconciling lines): set apart in italics. */
const RECONCILING = 'italic text-text-secondary';
/** The totals row. */
const TOTAL = 'font-semibold';

// ---- by doctor --------------------------------------------------------------------------------------------------

interface SectionProps {
  filters: ReportTabFilters;
  register: Register;
}

/** FR-011 (rule 6): per attributed provider, with *Not linked to a provider* and *Insurance companies*. */
function ByDoctorSection({ filters, register, own, onFilter }: SectionProps & { own: boolean; onFilter: ReportTabProps['onFilter'] }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const { can } = usePermissions();
  const { ref, seen } = useFirstView<HTMLDivElement>();
  const report = useReport((fresh) => reportsApi.revenueByDoctor({ ...paramsOf(filters), fresh }), depsOf(filters), { enabled: seen });
  const { refresh } = report;
  useEffect(() => {
    register('by_doctor', refresh);
    return () => register('by_doctor', null);
  }, [register, refresh]);

  const data = report.data;
  const m = (amount: string) => money(amount, data?.currency);
  const title = t('reports.revenue.by_doctor');

  return (
    <div ref={ref}>
      <Card
        title={title}
        aria-label={title}
        actions={
          <>
            {/* 050 (MVP v1.48 §20): *My income* follows Income Read. */}
            {own && can('income', 'read') && (
              <Link className="text-sm text-primary underline-offset-2 hover:underline" to="/billing/income">
                {t('reports.revenue.open_my_income')}
              </Link>
            )}
            <CsvButton path="revenue/by-doctor" params={paramsOf(filters)} table={title} />
          </>
        }
      >
        {report.error ? <Alert variant="error" className="mb-ds-3">{t('reports.load_failed')}</Alert> : null}
        {!data ? (
          !report.error && <Skeleton variant="block" />
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('reports.revenue.provider')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.visits')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.billed')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.credit_notes')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.net_billed')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.from_patients')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.per_visit')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.rows.length === 0 && !data.not_linked ? (
                <TableEmpty message={t('reports.empty')} colSpan={7} icon={<Inbox />} />
              ) : (
                <>
                  {data.rows.map((row) => {
                    const name = personName(row.provider, i18n.language);
                    return (
                      <TableRow key={row.provider.id}>
                        <TableCell>
                          {own || filters.provider_id === row.provider.id ? (
                            <span>{name}</span>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-primary"
                              title={t('reports.revenue.filter_provider', { name })}
                              onClick={() => onFilter({ provider_id: row.provider.id })}
                            >
                              {name}
                            </Button>
                          )}
                          {!row.provider.is_active && <span className="ms-ds-2 text-xs text-text-faint">{t('reports.revenue.inactive')}</span>}
                        </TableCell>
                        <TableCell align="end">{row.visits}</TableCell>
                        <TableCell align="end">{m(row.billed)}</TableCell>
                        <TableCell align="end">{m(row.credit_notes)}</TableCell>
                        <TableCell align="end">{m(row.net_billed)}</TableCell>
                        <TableCell align="end">{m(row.collected_patients)}</TableCell>
                        <TableCell align="end">{row.per_visit === null ? '—' : m(row.per_visit)}</TableCell>
                      </TableRow>
                    );
                  })}
                  {data.not_linked && (
                    <TableRow className={RECONCILING}>
                      <TableCell>{t('reports.revenue.not_linked')}</TableCell>
                      <TableCell align="end">—</TableCell>
                      <TableCell align="end">{m(data.not_linked.billed)}</TableCell>
                      <TableCell align="end">{m(data.not_linked.credit_notes)}</TableCell>
                      <TableCell align="end">{m(data.not_linked.net_billed)}</TableCell>
                      <TableCell align="end">{m(data.not_linked.collected_patients)}</TableCell>
                      <TableCell align="end">—</TableCell>
                    </TableRow>
                  )}
                  {data.insurers && (
                    <TableRow className={RECONCILING}>
                      <TableCell>{t('reports.revenue.insurers')}</TableCell>
                      <TableCell align="end">—</TableCell>
                      <TableCell align="end">—</TableCell>
                      <TableCell align="end">—</TableCell>
                      <TableCell align="end">—</TableCell>
                      <TableCell align="end">{m(data.insurers.collected)}</TableCell>
                      <TableCell align="end">—</TableCell>
                    </TableRow>
                  )}
                  <TableRow className={TOTAL}>
                    <TableCell>{t('reports.revenue.total')}</TableCell>
                    <TableCell align="end">{data.totals.visits}</TableCell>
                    <TableCell align="end">{m(data.totals.billed)}</TableCell>
                    <TableCell align="end">{m(data.totals.credit_notes)}</TableCell>
                    <TableCell align="end">{m(data.totals.net_billed)}</TableCell>
                    <TableCell align="end">{m(data.totals.collected)}</TableCell>
                    <TableCell align="end">—</TableCell>
                  </TableRow>
                </>
              )}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

// ---- by service -------------------------------------------------------------------------------------------------

/** FR-013 (rule 7): per service or category, consultations by visit category, with the reconciling rows. */
function ByServiceSection({ filters, register }: SectionProps) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const { ref, seen } = useFirstView<HTMLDivElement>();
  const [group, setGroup] = useState<reportsApi.ServiceGroup>('service');
  const report = useReport((fresh) => reportsApi.revenueByService({ ...paramsOf(filters), group, fresh }), [...depsOf(filters), group], { enabled: seen });
  const { refresh } = report;
  useEffect(() => {
    register('by_service', refresh);
    return () => register('by_service', null);
  }, [register, refresh]);

  const data = report.data;
  const m = (amount: string) => money(amount, data?.currency);
  const language = i18n.language;
  const named = (ref: reportsApi.NamedRef | null | undefined) => (ref ? (language === 'ar' && ref.name_ar ? ref.name_ar : ref.name) : t('reports.revenue.uncategorised'));
  const itemOf = (row: reportsApi.ByServiceRow) => {
    if (row.kind === 'service') return named(row.service);
    if (row.kind === 'category') return named(row.category);
    if (row.kind === 'consultation') return t(`invoice.consultation_line.${row.visit_category}`);
    return row.description ?? '';
  };
  const byCategory = (data?.group ?? group) === 'category';
  const columns = byCategory ? 4 : 5;
  const reconciling = data
    ? [
        { key: 'invoice_discounts', label: t('reports.revenue.invoice_discounts'), amount: data.invoice_discounts },
        { key: 'vat', label: t('reports.revenue.vat'), amount: data.vat },
        { key: 'credit_notes', label: t('reports.revenue.credit_notes'), amount: data.credit_notes },
      ]
    : [];
  const title = t('reports.revenue.by_service');

  return (
    <div ref={ref}>
      <Card
        title={title}
        aria-label={title}
        actions={
          <>
            <SegmentedControl
              name="revenue-service-group"
              size="sm"
              aria-label={t('reports.revenue.group_label')}
              options={[
                { value: 'service', label: t('reports.revenue.services') },
                { value: 'category', label: t('reports.revenue.categories') },
              ]}
              value={group}
              onChange={(next) => next && setGroup(next)}
            />
            <CsvButton path="revenue/by-service" params={{ ...paramsOf(filters), group }} table={title} />
          </>
        }
      >
        {report.error ? <Alert variant="error" className="mb-ds-3">{t('reports.load_failed')}</Alert> : null}
        {!data ? (
          !report.error && <Skeleton variant="block" />
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t(byCategory ? 'reports.revenue.category' : 'reports.revenue.item')}</TableHeaderCell>
                {!byCategory && <TableHeaderCell>{t('reports.revenue.category')}</TableHeaderCell>}
                <TableHeaderCell align="end">{t('reports.revenue.quantity')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.amount')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.revenue.share')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.rows.length === 0 ? (
                <TableEmpty message={t('reports.empty')} colSpan={columns} icon={<Inbox />} />
              ) : (
                data.rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell>{itemOf(row)}</TableCell>
                    {!byCategory && <TableCell>{row.kind === 'service' ? named(row.category) : '—'}</TableCell>}
                    <TableCell align="end">{row.quantity}</TableCell>
                    <TableCell align="end">{m(row.amount)}</TableCell>
                    <TableCell align="end">{formatPercent(row.share, language)}</TableCell>
                  </TableRow>
                ))
              )}
              <TableRow className={TOTAL}>
                <TableCell colSpan={columns - 2}>{t('reports.revenue.subtotal')}</TableCell>
                <TableCell align="end">{m(data.subtotal)}</TableCell>
                <TableCell align="end" />
              </TableRow>
              {reconciling.map((row) => (
                <TableRow key={row.key} className={RECONCILING}>
                  <TableCell colSpan={columns - 2}>{row.label}</TableCell>
                  <TableCell align="end">{m(row.amount)}</TableCell>
                  <TableCell align="end" />
                </TableRow>
              ))}
              <TableRow className={TOTAL}>
                <TableCell colSpan={columns - 2}>{t('reports.revenue.net_billed')}</TableCell>
                <TableCell align="end">{m(data.net_billed)}</TableCell>
                <TableCell align="end" />
              </TableRow>
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

// ---- the tab ----------------------------------------------------------------------------------------------------

/**
 * 025 US2 (FR-008–FR-015; MVP v1.20 §15 rules 5–7; contracts/ui.md *RevenueTab*): billed vs collected for the page's
 * period — the totals with their change against the comparison period, the chart beside the period table (a day opens
 * that day's cash summary for Payments Read holders), then *By doctor* (a name filters the page to that provider; the
 * doctor sees their own row and *Open My income*), *By service* (services or categories, with the reconciling rows)
 * and *By payment method*. The two lower sections load when first scrolled into view.
 */
export function RevenueTab({ filters, scope, onGenerated, onError, onFilter, onPrintable }: ReportTabProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const money = useMoney();
  const formatTime = useFormatTime();
  const { can } = usePermissions();
  const own = scope === 'summary';
  const main = useReport((fresh) => reportsApi.revenue({ ...paramsOf(filters), group_by: filters.group_by, fresh }), depsOf(filters));
  const data = main.data;

  // *Refresh* in the page header recomputes the answer and every section already loaded.
  const refreshers = useRef(new Map<string, (fresh?: boolean) => void>());
  const register = useCallback<Register>((key, refresh) => {
    if (refresh) refreshers.current.set(key, refresh);
    else refreshers.current.delete(key);
  }, []);
  const mainRefresh = main.refresh;
  const refreshAll = useCallback(() => {
    mainRefresh(true);
    refreshers.current.forEach((refresh) => refresh(true));
  }, [mainRefresh]);

  const generatedAt = data?.generated_at ?? null;
  useEffect(() => {
    onGenerated(generatedAt, generatedAt ? refreshAll : null);
  }, [generatedAt, refreshAll, onGenerated]);
  useEffect(() => {
    if (main.error) onError(main.error);
  }, [main.error, onError]);

  // US7: *Print* gathers the period table with *By doctor* and *By service* (fetched if not yet scrolled into view).
  const { from, to, group_by, branch_id, provider_id } = filters;
  useEffect(() => {
    if (!onPrintable) return;
    if (!data) {
      onPrintable(null);
      return;
    }
    const params = paramsOf({ from, to, group_by, branch_id, provider_id });
    onPrintable(async () => {
      const [byDoctor, byService] = await Promise.all([
        reportsApi.revenueByDoctor(params).catch(() => null),
        reportsApi.revenueByService({ ...params, group: 'service' }).catch(() => null),
      ]);
      return { tab: 'revenue', data: { revenue: data, byDoctor, byService } };
    });
  }, [data, from, to, group_by, branch_id, provider_id, onPrintable]);

  const m = (amount: string | null) => (amount === null ? '—' : money(amount, data?.currency));
  const cashDay = can('payments', 'read') && filters.group_by === 'day';
  const cashLink = (day: string) => `/billing/cash-summary?date=${day}${filters.branch_id ? `&branch_id=${filters.branch_id}` : ''}`;

  const chart = useMemo(
    () =>
      (data?.rows ?? []).map((row) => ({
        key: row.period,
        label: bucketLabel(row, filters.group_by, language),
        values: [Number(row.net_billed), Number(row.collected)],
      })),
    [data, filters.group_by, language]
  );

  if (!data) {
    return main.error ? <Alert variant="error">{t('reports.load_failed')}</Alert> : <Skeleton />;
  }

  const { totals, previous } = data;
  const periodText = periodLabel(filters.from, filters.to, language);

  return (
    <div className="space-y-ds-5">
      {main.error ? <Alert variant="warning">{t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })}</Alert> : null}

      <ReportTotals
        comparison={data.comparison}
        items={[
          { key: 'net_billed', label: t('reports.revenue.net_billed'), value: m(totals.net_billed), current: Number(totals.net_billed), previous: previous ? Number(previous.net_billed) : null },
          {
            key: 'collected',
            label: t('reports.revenue.collected'),
            value: m(totals.collected),
            current: Number(totals.collected),
            previous: previous ? Number(previous.collected) : null,
            hint: totals.collected_insurers !== null ? t('reports.revenue.collected_hint', { patients: m(totals.collected_patients), insurers: m(totals.collected_insurers) }) : undefined,
          },
          {
            key: 'collection_ratio',
            label: t('reports.revenue.collection_ratio'),
            value: formatPercent(totals.collection_ratio, language),
            current: totals.collection_ratio,
            previous: previous?.collection_ratio ?? null,
            points: true,
          },
          {
            key: 'vat',
            label: t('reports.revenue.vat'),
            value: m(totals.vat),
            hint: t('reports.revenue.vat_hint', { billed: m(totals.billed), credit_notes: m(totals.credit_notes) }),
          },
        ]}
      />

      <Card
        title={t('reports.revenue.by_period')}
        aria-label={t('reports.revenue.by_period')}
        actions={<CsvButton path="revenue" params={csvParamsOf(filters)} part="periods" table={t('reports.revenue.by_period')} />}
      >
        <BarChart
          data={chart}
          series={[
            { name: t('reports.revenue.net_billed'), token: 'chart-1' },
            { name: t('reports.revenue.collected'), token: 'chart-2' },
          ]}
          format={(value) => money(value, data.currency)}
          ariaLabel={t('reports.revenue.chart_label', { period: periodText })}
          emptyLabel={t('reports.empty')}
          className="mb-ds-4"
        />
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('reports.revenue.period')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.billed')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.credit_notes')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.net_billed')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.vat')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.from_patients')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.from_insurers')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.collected')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.revenue.ratio')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.rows.map((row) => {
              const label = bucketLabel(row, filters.group_by, language);
              return (
                <TableRow key={row.period}>
                  <TableCell>
                    {cashDay ? (
                      <Link className="text-primary underline-offset-2 hover:underline" to={cashLink(row.from)} title={t('reports.revenue.open_cash_summary', { day: label })}>
                        {label}
                      </Link>
                    ) : (
                      label
                    )}
                  </TableCell>
                  <TableCell align="end">{m(row.billed)}</TableCell>
                  <TableCell align="end">{m(row.credit_notes)}</TableCell>
                  <TableCell align="end">{m(row.net_billed)}</TableCell>
                  <TableCell align="end">{m(row.vat)}</TableCell>
                  <TableCell align="end">{m(row.collected_patients)}</TableCell>
                  <TableCell align="end">{m(row.collected_insurers)}</TableCell>
                  <TableCell align="end">{m(row.collected)}</TableCell>
                  <TableCell align="end">{formatPercent(row.collection_ratio, language)}</TableCell>
                </TableRow>
              );
            })}
            <TableRow className={TOTAL}>
              <TableCell>{t('reports.revenue.total')}</TableCell>
              <TableCell align="end">{m(totals.billed)}</TableCell>
              <TableCell align="end">{m(totals.credit_notes)}</TableCell>
              <TableCell align="end">{m(totals.net_billed)}</TableCell>
              <TableCell align="end">{m(totals.vat)}</TableCell>
              <TableCell align="end">{m(totals.collected_patients)}</TableCell>
              <TableCell align="end">{m(totals.collected_insurers)}</TableCell>
              <TableCell align="end">{m(totals.collected)}</TableCell>
              <TableCell align="end">{formatPercent(totals.collection_ratio, language)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Card>

      <ByDoctorSection filters={filters} register={register} own={own} onFilter={onFilter} />
      <ByServiceSection filters={filters} register={register} />

      <Card
        title={t('reports.revenue.by_method')}
        aria-label={t('reports.revenue.by_method')}
        actions={<CsvButton path="revenue" params={csvParamsOf(filters)} part="methods" table={t('reports.revenue.by_method')} />}
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('cashSummary.method')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('cashSummary.received')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('cashSummary.refunded')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('cashSummary.net')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.by_method.methods.map((row) => (
              <TableRow key={row.method}>
                <TableCell>{t(`payment.method.${row.method}`)}</TableCell>
                <TableCell align="end">{m(row.received)}</TableCell>
                <TableCell align="end">{m(row.refunded)}</TableCell>
                <TableCell align="end">{m(row.net)}</TableCell>
              </TableRow>
            ))}
            {data.by_method.insurers !== null && (
              <TableRow className={RECONCILING}>
                <TableCell>{t('reports.revenue.insurers')}</TableCell>
                <TableCell align="end">{m(data.by_method.insurers)}</TableCell>
                <TableCell align="end">—</TableCell>
                <TableCell align="end">{m(data.by_method.insurers)}</TableCell>
              </TableRow>
            )}
            <TableRow className={TOTAL}>
              <TableCell>{t('reports.revenue.total')}</TableCell>
              <TableCell align="end" />
              <TableCell align="end" />
              <TableCell align="end">{m(data.by_method.total)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

export default RevenueTab;
