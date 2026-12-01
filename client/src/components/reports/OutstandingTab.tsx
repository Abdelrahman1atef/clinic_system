import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Inbox, Send } from 'lucide-react';
import * as reportsApi from '../../api/reports';
import { usePermissions } from '../../hooks/usePermissions';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { personName } from '../billing/status';
import { SendMessageDialog } from '../messages/SendMessageDialog';
import { hubPath } from '../patients/hub/hubTabs';
import {
  Alert, BarChart, Button, Card, FilterBar, FilterBarItem, Input, Pagination, Skeleton, Table, TableBody, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow,
} from '../ui';
import { PRINT_LIST_ROWS } from '../../reports/businessReportData';
import { CsvButton } from './CsvButton';
import { clockTime, formatNumber, formatPercent } from './format';
import { ReportTotals } from './ReportTotals';
import type { ReportTabProps } from './reportTabs';
import { useReport } from './useReport';
import { useCurrency } from '../../hooks/useCurrency';
import { hasAtMostDigits } from '../../utils/currencyUnits';

/** Rows per page (the server's default). */
export const OUTSTANDING_PAGE_SIZE = 20;
/** The minimum amount is sent once the user stops typing for this long. */
export const MIN_BALANCE_DEBOUNCE_MS = 400;

/** A minimum the server accepts: money ≥ 0 with at most the clinic currency's digits (empty = one smallest unit; 045). */
const isMinimum = (typed: string, digits: number) => hasAtMostDigits(typed, digits) && Number(typed) <= 9999999999.999;

const BUCKETS: readonly reportsApi.AgeBucket[] = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'];

/** Patient, phone, invoices, outstanding, the five buckets, oldest due, last payment, actions. */
const COLUMNS = 12;

/**
 * 025 US3 (FR-016–FR-018; MVP v1.20 §15 rule 11; contracts/ui.md *OutstandingTab*): who owes the clinic money as it
 * stands today — the totals (*Outstanding*, *Over 90 days*, *Credits due to patients*, *Insurers owe* → the receivables
 * page), the ageing chart beside the list (largest first, paged, each patient's debt in the five age buckets, a name
 * opens the patient's *Billing* tab) with a totals row for the whole list, and *Send payment reminder* (023's send
 * dialog pre-filled — 2 clicks to send). A minimum amount (sent 400 ms after typing stops) leaves the small debts out
 * and says how many.
 */
export function OutstandingTab({ filters, onGenerated, onError, onPrintable }: ReportTabProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const language = i18n.language;
  const formatTime = useFormatTime();
  const { can } = usePermissions();
  const mayRemind = can('messages', 'send');
  const mayOpenPatient = can('patients', 'read');
  // 050 (MVP v1.48 §20): the insurer receivables are Income Read (was Invoices Read).
  const mayOpenReceivables = can('income', 'read');

  // The minimum as typed, and as sent (debounced; an invalid amount is never sent).
  const [minInput, setMinInput] = useState('');
  const [minBalance, setMinBalance] = useState('');
  const typed = minInput.trim();
  const minInvalid = typed !== '' && !isMinimum(typed, units.digits);
  useEffect(() => {
    if (minInvalid) return;
    const timer = setTimeout(() => setMinBalance(typed), MIN_BALANCE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, minInvalid]);

  // A new branch or minimum starts again at page 1 (derived from the list it pages — no effect).
  const listKey = `${filters.branch_id ?? ''}|${minBalance}`;
  const [paging, setPaging] = useState({ key: listKey, page: 1 });
  const page = paging.key === listKey ? paging.page : 1;
  const goTo = (next: number) => setPaging({ key: listKey, page: next });

  const report = useReport(
    (fresh) =>
      reportsApi.outstanding({
        branch_id: filters.branch_id ?? undefined,
        min_balance: minBalance || undefined,
        skip: (page - 1) * OUTSTANDING_PAGE_SIZE,
        take: OUTSTANDING_PAGE_SIZE,
        fresh,
      }),
    [filters.branch_id, minBalance, page]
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
  // US7: *Print* prints the list from its first patient (up to 100 rows; the CSV holds every row) with the same minimum.
  const branchId = filters.branch_id;
  useEffect(() => {
    if (!onPrintable) return;
    onPrintable(
      data
        ? async () => ({
            tab: 'outstanding',
            data: { outstanding: await reportsApi.outstanding({ branch_id: branchId ?? undefined, min_balance: minBalance || undefined, skip: 0, take: PRINT_LIST_ROWS }) },
          })
        : null
    );
  }, [data, branchId, minBalance, onPrintable]);

  const [reminding, setReminding] = useState<reportsApi.OutstandingItem | null>(null);

  const m = useCallback((amount: string) => formatMoney(amount, data?.currency ?? 'SAR', language), [data?.currency, language]);
  const chart = useMemo(
    () => (data ? BUCKETS.map((bucket) => ({ key: bucket, label: t(`reports.buckets.${bucket}`), values: [Number(data.totals.buckets[bucket])] })) : []),
    [data, t]
  );

  const minimum = (
    <FilterBar>
      <FilterBarItem>
        <Input
          type="number"
          name="min_balance"
          dir="ltr"
          inputMode="decimal"
          min={0}
          step={units.step}
          label={t('reports.outstanding.min_balance')}
          hint={minInvalid ? undefined : t('reports.outstanding.min_hint')}
          error={minInvalid ? t('reports.outstanding.min_invalid') : undefined}
          placeholder="0.01"
          value={minInput}
          onChange={(e) => setMinInput(e.target.value)}
        />
      </FilterBarItem>
    </FilterBar>
  );

  if (!data) {
    return (
      <div>
        {minimum}
        {report.error ? <Alert variant="error">{t('reports.load_failed')}</Alert> : <Skeleton />}
      </div>
    );
  }

  const { totals } = data;
  const count = (value: number) => formatNumber(value, language, 0);
  const patients = (value: number) => t('reports.outstanding.patients_count', { count: value, value: count(value) });
  const over90Share = Number(totals.outstanding) > 0 ? Number(totals.buckets.over_90) / Number(totals.outstanding) : null;
  const pageCount = Math.max(1, Math.ceil(data.total / OUTSTANDING_PAGE_SIZE));
  const listTitle = t('reports.outstanding.list');

  return (
    <div className="space-y-ds-5">
      {minimum}
      {report.error ? <Alert variant="warning">{t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })}</Alert> : null}

      <ReportTotals
        comparison={null}
        items={[
          { key: 'outstanding', label: t('reports.outstanding.outstanding'), value: m(totals.outstanding), hint: patients(totals.patients) },
          {
            key: 'over_90',
            label: t('reports.outstanding.over_90'),
            value: m(totals.buckets.over_90),
            hint: over90Share === null ? undefined : t('reports.outstanding.over_90_hint', { share: formatPercent(over90Share, language) }),
          },
          { key: 'credit_due', label: t('reports.outstanding.credit_due'), value: m(data.credit_due.amount), hint: patients(data.credit_due.patients) },
          {
            key: 'insurers_owe',
            label: t('reports.outstanding.insurers_owe'),
            value: m(data.insurers_owe),
            hint: mayOpenReceivables ? t('reports.outstanding.insurers_hint') : undefined,
            to: mayOpenReceivables ? '/billing/receivables' : undefined,
          },
        ]}
      />

      <Card
        title={listTitle}
        aria-label={listTitle}
        actions={<CsvButton path="outstanding" params={{ branch_id: filters.branch_id ?? undefined, min_balance: minBalance || undefined }} table={listTitle} />}
      >
        <BarChart
          data={chart}
          series={[{ name: t('reports.outstanding.outstanding'), token: 'chart-1' }]}
          format={(value) => m(String(value))}
          ariaLabel={t('reports.outstanding.chart_label')}
          emptyLabel={t('reports.outstanding.empty')}
          className="mb-ds-4"
        />
        <Table rowOffset={(page - 1) * OUTSTANDING_PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('reports.outstanding.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('reports.outstanding.phone')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.outstanding.invoices')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.outstanding.outstanding')}</TableHeaderCell>
              {BUCKETS.map((bucket) => (
                <TableHeaderCell key={bucket} align="end">
                  {t(`reports.buckets.${bucket}`)}
                </TableHeaderCell>
              ))}
              <TableHeaderCell>{t('reports.outstanding.oldest_due')}</TableHeaderCell>
              <TableHeaderCell>{t('reports.outstanding.last_payment')}</TableHeaderCell>
              <TableHeaderCell className="relative">
                <span className="sr-only">{t('common.actions')}</span>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.items.length === 0 ? (
              <TableEmpty message={t('reports.outstanding.empty')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              data.items.map((item) => {
                const name = personName(item.patient, language);
                return (
                  <TableRow openOnClick key={item.patient.id}>
                    <TableCell>
                      {mayOpenPatient ? (
                        <Link data-row-details
                          className="font-medium text-primary underline-offset-2 hover:underline"
                          to={hubPath(item.patient.id, 'billing')}
                          title={t('reports.outstanding.open_billing', { name })}
                        >
                          {name}
                        </Link>
                      ) : (
                        <span className="font-medium">{name}</span>
                      )}
                      <span className="block text-xs text-text-faint" dir="ltr">
                        {item.patient.patient_number}
                      </span>
                      {Number(item.credit_due) > 0 && (
                        <span className="block text-xs text-text-secondary">{t('reports.outstanding.credit_due_row', { amount: m(item.credit_due) })}</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span dir="ltr">{item.patient.phone}</span>
                    </TableCell>
                    <TableCell align="end">{count(item.invoices)}</TableCell>
                    <TableCell align="end" className="font-semibold">
                      {m(item.outstanding)}
                    </TableCell>
                    {BUCKETS.map((bucket) => (
                      <TableCell key={bucket} align="end">
                        {Number(item.buckets[bucket]) === 0 ? '—' : m(item.buckets[bucket])}
                      </TableCell>
                    ))}
                    <TableCell className="whitespace-nowrap">
                      <span dir="ltr">{item.oldest_due_date ?? '—'}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span dir="ltr">{item.last_payment_date ?? '—'}</span>
                    </TableCell>
                    <TableCell>
                      {mayRemind && (
                        <Button variant="secondary" size="sm" onClick={() => setReminding(item)}>
                          <Send className="h-4 w-4" aria-hidden="true" />
                          {t('messages.send_payment_reminder')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
            <TableRow className="font-semibold">
              <TableCell>{t('reports.outstanding.total')}</TableCell>
              <TableCell>{patients(totals.patients)}</TableCell>
              <TableCell align="end" />
              <TableCell align="end">{m(totals.outstanding)}</TableCell>
              {BUCKETS.map((bucket) => (
                <TableCell key={bucket} align="end">
                  {m(totals.buckets[bucket])}
                </TableCell>
              ))}
              <TableCell />
              <TableCell />
              <TableCell />
            </TableRow>
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={pageCount} onChange={goTo} />
        {data.below_minimum.patients > 0 && (
          <p className="mt-ds-3 text-sm text-text-secondary">
            {t('reports.outstanding.below_minimum', {
              count: data.below_minimum.patients,
              value: count(data.below_minimum.patients),
              min: m(data.filters.min_balance),
              amount: m(data.below_minimum.amount),
            })}
          </p>
        )}
      </Card>

      {mayRemind && reminding && (
        <SendMessageDialog
          open
          patient={{ id: reminding.patient.id, name: personName(reminding.patient, language) }}
          presetType="payment_reminder"
          contextLabel={t('messages.context.balance', { amount: m(reminding.outstanding) })}
          onClose={() => setReminding(null)}
        />
      )}
    </div>
  );
}

export default OutstandingTab;
