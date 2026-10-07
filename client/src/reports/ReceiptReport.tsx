import { ReportDocument, ReportSection } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import type { Payment } from '../api/payments';
import { formatMoney } from '../utils/money';

export interface ReceiptReportProps {
  payment: Pick<Payment, 'payment_number' | 'amount' | 'payment_method' | 'payment_date' | 'reference_number'>;
  /** The invoice the payment belongs to and what the patient still owes on it after the payment. */
  invoice: { invoice_number: string | null; patient_balance: string; currency: string };
  patient: ReportPatientHeader;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  language: string;
  t: (key: string) => string;
}

export const receiptLines = ({ payment, invoice, language, t }: Pick<ReceiptReportProps, 'payment' | 'invoice' | 'language' | 't'>): ReportLine[] => {
  const money = (v: string) => formatMoney(v, invoice.currency, language);
  const lines: ReportLine[] = [
    { label: t('reports.receipt.number'), value: payment.payment_number },
    { label: t('invoice.date'), value: payment.payment_date },
    { label: t('reports.receipt.invoice'), value: invoice.invoice_number ?? t('invoice.draft') },
    { label: t('invoice.method'), value: t(`payment.method.${payment.payment_method}`) },
  ];
  if (payment.reference_number) lines.push({ label: t('payment.reference'), value: payment.reference_number });
  lines.push({ label: t('reports.receipt.amount'), value: money(payment.amount) }, { label: t('reports.receipt.balance_after'), value: money(invoice.patient_balance) });
  return lines;
};

/** 022 R12: the receipt of one payment — letterhead, number, method, amount and what is left on the invoice. */
export const ReceiptReport = (props: ReceiptReportProps) => (
  <ReportDocument title={props.t('reports.receipt.title')} patient={props.patient} rtl={props.rtl} organization={props.organization}>
    <ReportSection title={props.t('reports.receipt.title')} lines={receiptLines(props)} rtl={props.rtl} />
  </ReportDocument>
);

export const buildReceiptReportBlob = (props: ReceiptReportProps) => renderPdfBlob(<ReceiptReport {...props} />);
