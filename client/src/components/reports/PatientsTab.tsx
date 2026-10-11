import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import * as reportsApi from '../../api/reports';
import { useFormatTime } from '../../utils/time';
import { Alert, BarChart, Card, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { CsvButton } from './CsvButton';
import { bucketLabel, clockTime, formatNumber, formatPercent } from './format';
import { periodLabel } from './periods';
import { ReportTotals } from './ReportTotals';
import type { ReportTabProps } from './reportTabs';
import { useReport } from './useReport';

const TOTAL = 'font-semibold';

/**
 * 025 US5 (FR-023–FR-024; MVP v1.20 §15 rule 10; contracts/ui.md *PatientsTab*): the patients seen in the period, new to
 * the clinic or returning, with their change — the chart beside the trend table (each row counts the patients seen in
 * it, the totals each patient once) — the registrations with how many have had a first visit and, for Owner and Admin,
 * *Where patients come from* (each referral source and *not recorded*: registered, share, had a first visit, with
 * horizontal bars). The doctor sees their own patients and no acquisition.
 */
export function PatientsTab({ filters, onGenerated, onError, onPrintable }: ReportTabProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const formatTime = useFormatTime();
  const report = useReport(
    (fresh) => reportsApi.patients({ from: filters.from, to: filters.to, group_by: filters.group_by, branch_id: filters.branch_id ?? undefined, fresh }),
    [filters.from, filters.to, filters.group_by, filters.branch_id]
  );
  const data = report.data;

  const { refresh } = report;
  const refreshFresh = useCallback(() => refresh(true), [refresh]);
  const generatedAt = data?.generated_at ?? null;
  useEffect(() => {
    onGenerated(generatedAt, generatedAt ? refreshFresh : null);
  }, [generatedAt, refreshFresh, onGenerated]);
  useEffect(() => {
    if (report.error) onError(report.error);
  }, [report.error, onError]);
  // US7: *Print* prints the answer on screen.
  useEffect(() => {
    onPrintable?.(data ? async () => ({ tab: 'patients', data: { patients: data } }) : null);
  }, [data, onPrintable]);

  const count = useCallback((value: number) => formatNumber(value, language, 0), [language]);
  const chart = useMemo(
    () => (data?.trend ?? []).map((row) => ({ key: row.period, label: bucketLabel(row, filters.group_by, language), values: [row.new, row.returning] })),
    [data, filters.group_by, language]
  );
  const sources = useMemo(
    () => (data?.acquisition ?? []).map((row) => ({ key: row.source, label: t(`reports.sources.${row.source}`), values: [row.count] })),
    [data, t]
  );

  if (!data) {
    return report.error ? <Alert variant="error">{t('reports.load_failed')}</Alert> : <Skeleton />;
  }

  const periodText = periodLabel(filters.from, filters.to, language);
  const csvParams = { from: filters.from, to: filters.to, group_by: filters.group_by, branch_id: filters.branch_id ?? undefined };
  const trendTitle = t('reports.patients.trend');
  const acquisitionTitle = t('reports.patients.acquisition');
  const { previous } = data;

  return (
    <div className="space-y-ds-5">
      {report.error ? <Alert variant="warning">{t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })}</Alert> : null}

      <ReportTotals
        comparison={data.comparison}
        items={[
          { key: 'seen', label: t('reports.patients.seen'), value: count(data.seen), current: data.seen, previous: previous?.seen ?? null },
          { key: 'new', label: t('reports.patients.new'), value: count(data.new), current: data.new, previous: previous?.new ?? null },
          { key: 'returning', label: t('reports.patients.returning'), value: count(data.returning), current: data.returning, previous: previous?.returning ?? null },
          {
            key: 'registrations',
            label: t('reports.patients.registrations'),
            value: count(data.registrations),
            current: data.registrations,
            previous: previous?.registrations ?? null,
            hint: data.converted === null ? undefined : t('reports.patients.converted_hint', { count: data.converted, value: count(data.converted) }),
          },
          // 026 (D22, FR-051): imported patients are shown apart from registrations — all scope only.
          ...(data.imported
            ? [{ key: 'imported', label: t('reports.patients.imported'), value: count(data.imported.total), current: data.imported.total, previous: null }]
            : []),
        ]}
      />

      <Card title={trendTitle} aria-label={trendTitle} actions={<CsvButton path="patients" params={csvParams} part="seen" table={trendTitle} />}>
        <BarChart
          data={chart}
          series={[
            { name: t('reports.patients.new'), token: 'chart-1' },
            { name: t('reports.patients.returning'), token: 'chart-2' },
          ]}
          format={(value) => formatNumber(value, language, 0)}
          ariaLabel={t('reports.patients.chart_label', { period: periodText })}
          emptyLabel={t('reports.empty')}
          className="mb-ds-4"
        />
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('reports.patients.period')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.patients.seen')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.patients.new')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.patients.returning')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.trend.map((row) => (
              <TableRow key={row.period}>
                <TableCell>{bucketLabel(row, filters.group_by, language)}</TableCell>
                <TableCell align="end">{count(row.seen)}</TableCell>
                <TableCell align="end">{count(row.new)}</TableCell>
                <TableCell align="end">{count(row.returning)}</TableCell>
              </TableRow>
            ))}
            <TableRow className={TOTAL}>
              <TableCell>{t('reports.patients.total')}</TableCell>
              <TableCell align="end">{count(data.seen)}</TableCell>
              <TableCell align="end">{count(data.new)}</TableCell>
              <TableCell align="end">{count(data.returning)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <p className="mt-ds-3 text-sm text-text-secondary">{t('reports.patients.trend_note')}</p>
      </Card>

      {data.acquisition && (
        <Card
          title={acquisitionTitle}
          aria-label={acquisitionTitle}
          actions={<CsvButton path="patients" params={csvParams} part="acquisition" table={acquisitionTitle} />}
        >
          <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('reports.patients.source')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('reports.patients.registered')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('reports.patients.share')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('reports.patients.had_first_visit')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.acquisition.map((row) => (
                  <TableRow key={row.source}>
                    <TableCell>{t(`reports.sources.${row.source}`)}</TableCell>
                    <TableCell align="end">{count(row.count)}</TableCell>
                    <TableCell align="end">{formatPercent(row.share, language)}</TableCell>
                    <TableCell align="end">{count(row.converted)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className={TOTAL}>
                  <TableCell>{t('reports.patients.total')}</TableCell>
                  <TableCell align="end">{count(data.registrations)}</TableCell>
                  <TableCell align="end" />
                  <TableCell align="end">{data.converted === null ? '—' : count(data.converted)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <BarChart
              data={sources}
              orientation="horizontal"
              series={[{ name: t('reports.patients.registered'), token: 'chart-1' }]}
              format={(value) => formatNumber(value, language, 0)}
              ariaLabel={t('reports.patients.acquisition_chart_label', { period: periodText })}
              emptyLabel={t('reports.empty')}
            />
          </div>
        </Card>
      )}

      {data.imported && (
        <Card
          title={t('reports.patients.imported')}
          aria-label={t('reports.patients.imported')}
          actions={<CsvButton path="patients" params={csvParams} part="imported" table={t('reports.patients.imported')} />}
        >
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('reports.patients.period')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.patients.imported')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.imported.rows.map((row) => (
                <TableRow key={row.period}>
                  <TableCell dir="ltr">{row.period}</TableCell>
                  <TableCell align="end">{count(row.count)}</TableCell>
                </TableRow>
              ))}
              <TableRow className={TOTAL}>
                <TableCell>{t('reports.patients.total')}</TableCell>
                <TableCell align="end">{count(data.imported.total)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

export default PatientsTab;
