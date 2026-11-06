import { ReportDocument, ReportSection } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader } from './builders';
import type { CashSummary } from '../api/billing';
import { formatMoney } from '../utils/money';
import { formatLongDay } from '../utils/date';

export interface CashSummaryReportProps {
  summary: CashSummary;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  language: string;
  t: (key: string) => string;
}

const received = (money: (v: string) => string, f: { received: string; refunded: string; net: string }, t: (key: string) => string) =>
  `${money(f.net)} (${t('cashSummary.received')} ${money(f.received)}, ${t('cashSummary.refunded')} ${money(f.refunded)})`;

export const cashSummaryLines = ({ summary, language, t }: Pick<CashSummaryReportProps, 'summary' | 'language' | 't'>) => {
  const money = (v: string) => formatMoney(v, summary.currency, language);
  const totals: ReportLine[] = [
    { label: t('cashSummary.date'), value: formatLongDay(summary.date, language) },
    { label: t('cashSummary.received'), value: money(summary.total_received) },
    { label: t('cashSummary.refunded'), value: money(summary.total_refunded) },
    { label: t('cashSummary.net'), value: money(summary.net) },
  ];
  const methods: ReportLine[] = summary.by_method.map((m) => ({ label: t(`payment.method.${m.method}`), value: received(money, m, t) }));
  const receivers: ReportLine[] = summary.by_receiver.map((r) => ({ label: language === 'ar' && r.receiver.name_ar ? r.receiver.name_ar : r.receiver.name, value: received(money, r, t) }));
  return { totals, methods, receivers };
};

/** 022 US9: the day's cash - totals, by method and by receiver. Not about a patient, so no report event (contracts/ui.md). */
export const CashSummaryReport = (props: CashSummaryReportProps) => {
  const { totals, methods, receivers } = cashSummaryLines(props);
  const { t, rtl } = props;
  return (
    <ReportDocument title={t('cashSummary.title')} rtl={rtl} organization={props.organization}>
      <ReportSection title={t('cashSummary.title')} lines={totals} rtl={rtl} />
      <ReportSection title={t('cashSummary.by_method')} lines={methods} rtl={rtl} />
      <ReportSection title={t('cashSummary.by_receiver')} lines={receivers} rtl={rtl} />
    </ReportDocument>
  );
};

export const buildCashSummaryReportBlob = (props: CashSummaryReportProps) => renderPdfBlob(<CashSummaryReport {...props} />);
