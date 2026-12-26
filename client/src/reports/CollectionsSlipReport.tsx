import { ReportDocument, ReportSection, ReportTable } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader } from './builders';
import type { Collections } from '../api/billing';
import type { CashCount } from '../api/cash-counts';
import { differenceText } from '../components/billing/cashCountText';
import { clockTime } from '../components/reports/format';
import { formatLongDay, formatLongInstant, localToday } from '../utils/date';
import { localDigits } from './digits';
import { formatMoney } from '../utils/money';

/**
 * 050 (MVP v1.48 §12 rule 37, FR-013): the hand-over slip of one person's collections — the clinic header, the cashier (name,
 * employee number), the branch, the day, when it was printed, the totals by method, the cash to hand over and every row, with
 * two signature blocks: *Handed over by* / *Received by* (name, signature, time). Not about a patient, so no report event (as
 * the cash summary). A day with nothing recorded still prints (a nil hand-over). v1.53 (clinic feedback 2026-10-30): a period
 * prints *Period* from–to, a line per day and the rows with their day.
 */
export interface CollectionsSlipReportProps {
  collections: Collections;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  language: string;
  /** When the slip is printed, as the reader reads a time. */
  printedAt: string;
  /** `HH:mm` as the reader reads it (the user's 12/24-hour preference); unchanged by default. */
  formatTime?: (hhmm: string) => string;
  t: (key: string) => string;
}

/** FR-004: the printing moment (an ISO instant the page hands over) as a long date and the reader's time; anything that is not a date is printed as it came. */
const printedStamp = (value: string, language: string, formatTime: (hhmm: string) => string): string =>
  Number.isNaN(Date.parse(value)) ? value : `${formatLongInstant(value, language)} ${formatTime(clockTime(value))}`;

const nameOf = (p: { name: string; name_ar: string | null }, language: string): string => (language === 'ar' && p.name_ar ? p.name_ar : p.name);

export const collectionsSlipLines = ({ collections: c, language, printedAt, formatTime: formatClock = (hhmm) => hhmm, t }: Omit<CollectionsSlipReportProps, 'organization' | 'rtl'>) => {
  const formatTime = (hhmm: string) => localDigits(formatClock(hhmm), language === 'ar');
  const money = (v: string) => formatMoney(v, c.currency, language);
  const branchName = (language === 'ar' && c.branch.name_ar ? c.branch.name_ar : c.branch.name) ?? '—';
  const period = c.from !== c.to;
  const header: ReportLine[] = [
    { label: t('collections.slip.cashier'), value: nameOf(c.cashier, language) },
    { label: t('collections.slip.employee_number'), value: c.cashier.employee_number ?? '—' },
    { label: t('collections.slip.branch'), value: branchName },
    period ? { label: t('collections.slip.period'), value: `${formatLongDay(c.from, language)} – ${formatLongDay(c.to, language)}` } : { label: t('collections.slip.day'), value: formatLongDay(c.date, language) },
    { label: t('collections.slip.printed_at'), value: printedStamp(printedAt, language, formatTime) },
  ];
  const totals: ReportLine[] = [
    { label: t('collections.received'), value: money(c.total_received) },
    { label: t('collections.refunded'), value: money(c.total_refunded) },
    { label: t('collections.net'), value: money(c.net) },
    { label: t('collections.invoice_count'), value: localDigits(String(c.invoice_count), language === 'ar') },
    { label: t('collections.cash_to_hand_over'), value: money(c.cash_to_hand_over) },
  ];
  const methodColumns = [t('collections.method'), t('collections.received'), t('collections.refunded'), t('collections.net'), t('collections.count')];
  const methodRows = c.by_method.map((m) => [t(`payment.method.${m.method}`), money(m.received), money(m.refunded), money(m.net), localDigits(String(m.count), language === 'ar')]);
  const dayColumns = [t('collections.day'), t('collections.received'), t('collections.refunded'), t('collections.net'), t('collections.cash_to_hand_over'), t('collections.count')];
  const dayRows = period ? c.by_day.map((d) => [formatLongDay(d.date, language), money(d.received), money(d.refunded), money(d.net), money(d.cash_to_hand_over), localDigits(String(d.count), language === 'ar')]) : [];
  const rowColumns = [t('collections.recorded_at'), t('collections.number'), t('collections.invoice'), t('collections.patient'), t('collections.method'), t('collections.amount')];
  const rows = [...c.payments, ...c.refunds].map((r) => [
    period ? `${formatLongDay(r.recorded_date, language)} ${formatTime(r.recorded_time)}` : formatTime(r.recorded_time),
    r.payment_number,
    r.invoice.invoice_number ?? '—',
    nameOf(r.patient, language),
    t(`payment.method.${r.payment_method}`),
    r.kind === 'refund' ? `-${money(r.amount)}` : money(r.amount),
  ]);
  const handedOverBy: ReportLine[] = [
    { label: t('collections.slip.name'), value: nameOf(c.cashier, language) },
    { label: t('collections.slip.signature'), value: '', rule: true },
    { label: t('collections.slip.time'), value: '____ : ____' },
  ];
  const receivedBy: ReportLine[] = [
    { label: t('collections.slip.name'), value: '', rule: true },
    { label: t('collections.slip.signature'), value: '', rule: true },
    { label: t('collections.slip.time'), value: '____ : ____' },
  ];
  return { header, totals, methodColumns, methodRows, dayColumns, dayRows, rowColumns, rows, handedOverBy, receivedBy };
};

export const CollectionsSlipReport = (props: CollectionsSlipReportProps) => {
  const { header, totals, methodColumns, methodRows, dayColumns, dayRows, rowColumns, rows, handedOverBy, receivedBy } = collectionsSlipLines(props);
  const { t, rtl } = props;
  return (
    <ReportDocument title={t('collections.slip.title')} rtl={rtl} organization={props.organization}>
      <ReportSection title={t('collections.slip.details')} lines={header} rtl={rtl} />
      <ReportSection title={t('collections.totals')} lines={totals} rtl={rtl} />
      <ReportTable title={t('collections.by_method')} columns={methodColumns} rows={methodRows} rtl={rtl} />
      {dayRows.length > 0 && <ReportTable title={t('collections.by_day')} columns={dayColumns} rows={dayRows} repeatHead rtl={rtl} />}
      <ReportTable title={t('collections.rows')} columns={rowColumns} rows={rows} note={rows.length === 0 ? t('collections.empty') : undefined} repeatHead rtl={rtl} />
      <ReportSection title={t('collections.slip.handed_over_by')} lines={handedOverBy} rtl={rtl} />
      <ReportSection title={t('collections.slip.received_by')} lines={receivedBy} rtl={rtl} />
    </ReportDocument>
  );
};

export const buildCollectionsSlipBlob = (props: CollectionsSlipReportProps) => renderPdfBlob(<CollectionsSlipReport {...props} />);

export interface CashCountSlipReportProps {
  count: CashCount;
  currency: string;
  /** The cashier's employee number when the caller has it (the cash position carries it; a count does not). */
  employeeNumber?: string | null;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  language: string;
  printedAt: string;
  /** `HH:mm` as the reader reads it (the user's 12/24-hour preference); unchanged by default. */
  formatTime?: (hhmm: string) => string;
  t: (key: string) => string;
}

/**
 * v1.63.13 (MVP §12 rule 47, *Hand-over slip*): the same slip, printed from a cash count - who, where, when, then *Counted*, *Expected*, *Difference*,
 * *Handed over* and *Float left*, and the signature blocks *Handed over by* / *Received by*. A baseline compares nothing: it prints *Baseline* in
 * place of the expected amount and the difference.
 */
export const cashCountSlipLines = ({ count: c, currency, employeeNumber, language, printedAt, formatTime: formatClock = (hhmm) => hhmm, t }: Omit<CashCountSlipReportProps, 'organization' | 'rtl'>) => {
  const formatTime = (hhmm: string) => localDigits(formatClock(hhmm), language === 'ar');
  const money = (v: string) => formatMoney(v, currency, language);
  const branchName = (language === 'ar' && c.branch.name_ar ? c.branch.name_ar : c.branch.name) ?? '—';
  const header: ReportLine[] = [
    { label: t('collections.slip.cashier'), value: nameOf(c.cashier, language) },
    ...(employeeNumber !== undefined ? [{ label: t('collections.slip.employee_number'), value: employeeNumber ?? '—' }] : []),
    { label: t('collections.slip.branch'), value: branchName },
    { label: t('cashCounts.slip.counted_at'), value: `${formatLongDay(localToday(new Date(c.counted_at)), language)} ${formatTime(clockTime(c.counted_at))}` },
    { label: t('cashCounts.slip.counted_by'), value: nameOf(c.counted_by, language) },
    { label: t('collections.slip.printed_at'), value: printedStamp(printedAt, language, formatTime) },
  ];
  const figures: ReportLine[] = c.is_baseline
    ? [
        { label: t('cashCounts.slip.result'), value: t('cashCounts.result.baseline') },
        { label: t('cashCounts.counted'), value: money(c.counted_amount) },
        { label: t('cashCounts.handed_over'), value: money(c.handed_over_amount) },
        { label: t('cashCounts.float_left'), value: money(c.float_amount) },
      ]
    : [
        { label: t('cashCounts.expected'), value: money(c.expected_amount ?? '0') },
        { label: t('cashCounts.counted'), value: money(c.counted_amount) },
        { label: t('cashCounts.difference'), value: differenceText(c, currency, language, t) },
        { label: t('cashCounts.handed_over'), value: money(c.handed_over_amount) },
        { label: t('cashCounts.float_left'), value: money(c.float_amount) },
      ];
  if (c.note) figures.push({ label: t('cashCounts.note'), value: c.note });
  const handedOverBy: ReportLine[] = [
    { label: t('collections.slip.name'), value: nameOf(c.cashier, language) },
    { label: t('collections.slip.signature'), value: '', rule: true },
    { label: t('collections.slip.time'), value: '____ : ____' },
  ];
  const receivedBy: ReportLine[] = [
    { label: t('collections.slip.name'), value: '', rule: true },
    { label: t('collections.slip.signature'), value: '', rule: true },
    { label: t('collections.slip.time'), value: '____ : ____' },
  ];
  return { header, figures, handedOverBy, receivedBy };
};

export const CashCountSlipReport = (props: CashCountSlipReportProps) => {
  const { header, figures, handedOverBy, receivedBy } = cashCountSlipLines(props);
  const { t, rtl } = props;
  return (
    <ReportDocument title={t('collections.slip.title')} rtl={rtl} organization={props.organization}>
      <ReportSection title={t('collections.slip.details')} lines={header} rtl={rtl} />
      <ReportSection title={t('cashCounts.slip.figures')} lines={figures} rtl={rtl} />
      <ReportSection title={t('collections.slip.handed_over_by')} lines={handedOverBy} rtl={rtl} />
      <ReportSection title={t('collections.slip.received_by')} lines={receivedBy} rtl={rtl} />
    </ReportDocument>
  );
};

export const buildCashCountSlipBlob = (props: CashCountSlipReportProps) => renderPdfBlob(<CashCountSlipReport {...props} />);

export default CollectionsSlipReport;
