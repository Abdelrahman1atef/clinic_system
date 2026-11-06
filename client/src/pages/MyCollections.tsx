import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HandCoins, Inbox, Printer } from 'lucide-react';
import * as billingApi from '../api/billing';
import { isApiError } from '../api/client';
import { recordReportEvent } from '../api/report-events';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { localToday } from '../utils/date';
import { exportErrorMessage } from '../utils/exportError';
import { formatMoney } from '../utils/money';
import { useFormatTime } from '../utils/time';
import { clockTime } from '../components/reports/format';
import { loadOrganizationHeader, printPdf } from '../components/billing/reportHeaders';
import { invoicePath, personName } from '../components/billing/status';
import { LatestCashCounts } from '../components/billing/LatestCashCounts';
import {
  Alert, Badge, Button, Card, FilterBar, FilterBarItem, Input, PageHeader, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

/** `?date=` when it is a real calendar day (`YYYY-MM-DD`), else nothing. */
const validDay = (value: string | null): string | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : null;
};

/** `?branch_id=` / `?received_by=` when it is an id (the server answers 404 for an unknown one, 403 for someone else under (a)). */
const validId = (value: string | null): string | null =>
  value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;

/**
 * 050 (MVP v1.48 §12 rule 37; the dentist's feedback of 2026-10-27, owner decisions 2026-10-28): *My collections* — what the
 * signed-in person recorded today (or `?date=`) in the active branch, by the time it was recorded: received, refunded and net
 * by method, the cash to hand over, the invoices collected on, the payments and the refunds (a row dated another day is marked
 * *Dated …*). *Print hand-over slip* builds the slip with signature lines (no patient, so no report event). A full Payments Read
 * opens one person's collections from the cash summary's *By receiver* card (`?received_by=&date=&branch_id=`).
 * v1.53 (clinic feedback 2026-10-30, MVP §12 rule 37): *From* / *To* read a period (at most 31 days, `?from=&to=`) — a line per
 * day, the rows dated, and the slip of the whole period.
 */
export default function MyCollections() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const formatTime = useFormatTime();
  const [params] = useSearchParams();
  const receivedBy = validId(params.get('received_by'));
  const branchId = validId(params.get('branch_id')) ?? user?.branch_id ?? '';
  const [from, setFrom] = useState(() => validDay(params.get('from')) ?? validDay(params.get('date')) ?? localToday());
  const [to, setTo] = useState(() => validDay(params.get('to')) ?? validDay(params.get('from')) ?? validDay(params.get('date')) ?? localToday());
  // What is read: an empty or reversed field (while typing) falls back to one day.
  const start = from || localToday();
  const end = to && to >= start ? to : start;
  const period = start !== end;
  const [data, setData] = useState<billingApi.Collections | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // One day reads as before (`date`); a period sends both ends.
      const days = period ? { from: start, to: end } : { date: start };
      setData(await billingApi.collections({ ...days, branch_id: branchId || undefined, received_by: receivedBy ?? undefined }));
      setError(null);
    } catch (err) {
      setData(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [start, end, period, branchId, receivedBy, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const language = i18n.language;
  const rtl = language === 'ar';
  const currency = data?.currency ?? user?.organization?.currency ?? 'SAR';
  const money = (v: string) => formatMoney(v, currency, language);
  const someoneElse = !!data && data.cashier.id !== user?.id;
  const title = someoneElse && data ? t('collections.title_of', { name: personName(data.cashier, language) }) : t('collections.title');
  const branchName = data ? ((rtl && data.branch.name_ar ? data.branch.name_ar : data.branch.name) ?? '') : '';

  const print = async () => {
    if (!data) return;
    setPrinting(true);
    try {
      // 062 (FR-052): not about a patient - the event first, never blocking the print.
      void recordReportEvent({ kind: 'collections_slip', format: 'pdf' }).catch(() => undefined);
      await printPdf(async () => {
        const [{ buildCollectionsSlipBlob }, organization] = await Promise.all([
          import('../reports/CollectionsSlipReport'),
          loadOrganizationHeader(user?.organization, t('reports.tax_number')),
        ]);
        return buildCollectionsSlipBlob({
          collections: data,
          organization,
          rtl,
          language,
          printedAt: `${localToday()} ${formatTime(clockTime(new Date().toISOString()))}`,
          formatTime,
          t,
        });
      });
    } catch (err) {
      setError(exportErrorMessage(err, t));
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={title}
        icon={<HandCoins />}
        subtitle={branchName ? t('collections.subtitle_branch', { branch: branchName }) : t('collections.subtitle')}
        actions={
          <Button size="sm" variant="secondary" disabled={!data || printing} onClick={() => void print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t('collections.print_slip')}
          </Button>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Input
            name="collections-from"
            type="date"
            dir="ltr"
            label={t('collections.from')}
            value={from}
            onChange={(e) => {
              const next = e.target.value;
              setFrom(next);
              // A start after the end moves the end with it (one day).
              if (next && next > to) setTo(next);
            }}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Input name="collections-to" type="date" dir="ltr" label={t('collections.to')} value={to} min={start} onChange={(e) => setTo(e.target.value)} />
        </FilterBarItem>
      </FilterBar>

      {loading && !data ? (
        <Skeleton />
      ) : (
        data && (
          <>
            <StatsGrid>
              <StatCard label={t('collections.received')} value={money(data.total_received)} hint={t('collections.invoice_count_hint', { count: data.invoice_count })} />
              <StatCard label={t('collections.refunded')} value={money(data.total_refunded)} />
              <StatCard label={t('collections.net')} value={money(data.net)} />
              <StatCard label={t('collections.cash_to_hand_over')} value={money(data.cash_to_hand_over)} iconVariant="green" icon={<HandCoins />} />
            </StatsGrid>

            {/* v1.63.13 (§12 rule 47): the person's latest cash counts - a shortage is never hidden from them. */}
            {can('cash_counts', 'read') && <LatestCashCounts cashierId={data.cashier.id} currency={currency} />}

            <Card title={t('collections.by_method')} className="mb-ds-4">
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('collections.method')}</TableHeaderCell>
                    <TableHeaderCell>{t('collections.received')}</TableHeaderCell>
                    <TableHeaderCell>{t('collections.refunded')}</TableHeaderCell>
                    <TableHeaderCell>{t('collections.net')}</TableHeaderCell>
                    <TableHeaderCell>{t('collections.count')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.by_method.length === 0 ? (
                    <TableEmpty message={t('collections.empty')} colSpan={5} icon={<Inbox />} />
                  ) : (
                    data.by_method.map((m) => (
                      <TableRow key={m.method}>
                        <TableCell>{t(`payment.method.${m.method}`)}</TableCell>
                        <TableCell>{money(m.received)}</TableCell>
                        <TableCell>{money(m.refunded)}</TableCell>
                        <TableCell>{money(m.net)}</TableCell>
                        <TableCell>{m.count}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </Card>

            {period && (
              <Card title={t('collections.by_day')} className="mb-ds-4">
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>{t('collections.day')}</TableHeaderCell>
                      <TableHeaderCell>{t('collections.received')}</TableHeaderCell>
                      <TableHeaderCell>{t('collections.refunded')}</TableHeaderCell>
                      <TableHeaderCell>{t('collections.net')}</TableHeaderCell>
                      <TableHeaderCell>{t('collections.cash_to_hand_over')}</TableHeaderCell>
                      <TableHeaderCell>{t('collections.count')}</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.by_day.length === 0 ? (
                      <TableEmpty message={t('collections.empty')} colSpan={6} icon={<Inbox />} />
                    ) : (
                      data.by_day.map((d) => (
                        <TableRow key={d.date}>
                          <TableCell><span dir="ltr">{d.date}</span></TableCell>
                          <TableCell>{money(d.received)}</TableCell>
                          <TableCell>{money(d.refunded)}</TableCell>
                          <TableCell>{money(d.net)}</TableCell>
                          <TableCell>{money(d.cash_to_hand_over)}</TableCell>
                          <TableCell>{d.count}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </Card>
            )}

            <RowsTable title={t('collections.payments')} empty={t('collections.empty')} rows={data.payments} money={money} formatTime={formatTime} language={language} dated={period} />
            {data.refunds.length > 0 && (
              <RowsTable title={t('collections.refunds')} empty={t('collections.empty')} rows={data.refunds} money={money} formatTime={formatTime} language={language} dated={period} />
            )}
          </>
        )
      )}
    </div>
  );
}

interface RowsTableProps {
  title: string;
  empty: string;
  rows: billingApi.CollectionRow[];
  money: (v: string) => string;
  formatTime: (hhmm: string) => string;
  language: string;
  /** A period: each row names its recorded day too. */
  dated?: boolean;
}

const RowsTable = ({ title, empty, rows, money, formatTime, language, dated = false }: RowsTableProps) => {
  const { t } = useTranslation();
  return (
    <TableCard title={title} className="mb-ds-4">
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('collections.recorded_at')}</TableHeaderCell>
            <TableHeaderCell>{t('collections.number')}</TableHeaderCell>
            <TableHeaderCell>{t('collections.invoice')}</TableHeaderCell>
            <TableHeaderCell>{t('collections.patient')}</TableHeaderCell>
            <TableHeaderCell>{t('collections.method')}</TableHeaderCell>
            <TableHeaderCell>{t('collections.amount')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length === 0 ? (
            <TableEmpty message={empty} colSpan={6} icon={<Inbox />} />
          ) : (
            rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">
                  <span dir="ltr">{dated ? `${r.recorded_date} ${formatTime(r.recorded_time)}` : formatTime(r.recorded_time)}</span>
                  {r.back_dated && (
                    <Badge variant="warning" className="ms-ds-2">
                      {t('collections.back_dated', { date: r.payment_date })}
                    </Badge>
                  )}
                </TableCell>
                <TableCell><span dir="ltr">{r.payment_number}</span></TableCell>
                <TableCell>
                  <Link className="text-primary underline-offset-2 hover:underline" to={invoicePath(r.invoice.id)}><span dir="ltr">{r.invoice.invoice_number ?? '—'}</span></Link>
                </TableCell>
                <TableCell>{personName(r.patient, language)}</TableCell>
                <TableCell>{t(`payment.method.${r.payment_method}`)}</TableCell>
                <TableCell className="whitespace-nowrap">{r.kind === 'refund' ? `-${money(r.amount)}` : money(r.amount)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableCard>
  );
};
