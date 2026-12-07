import { ReportDocument, ReportSection } from './ReportDocument';
import { EInvoiceQr } from './EInvoiceQr';
import type { QrPath } from './qr';
import { buyerLines, phase1RateRows, rateLines, sellerLines, type VatRateRow } from './einvoiceLines';
import { EInvoiceLinesTable } from './EInvoiceLinesTable';
import type { EInvoicePrint, EInvoiceSeller } from '../api/einvoicing';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import type { InvoiceCreditNote } from '../api/invoices';
import { formatMoney } from '../utils/money';
import { formatLongInstant } from '../utils/date';
import { localDigits } from './digits';
import type { Translate } from '../components/billing/status';

export interface CreditNoteReportProps {
  note: Pick<InvoiceCreditNote, 'credit_number' | 'reason' | 'patient_amount' | 'insurer_amount' | 'patient_tax' | 'insurer_tax'> & { created_at?: string };
  /** `vat_rate` names the VAT line ("VAT (15 %)"). */
  invoice: { invoice_number: string | null; currency: string; vat_rate: string };
  patient: ReportPatientHeader;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  language: string;
  t: Translate;
  /** 063: the credit note's e-invoice QR and state - without it the print is exactly the pre-e-invoicing print. */
  einvoice?: { qr: QrPath | null; test: boolean; seller?: EInvoiceSeller | null; issuedAt?: string; print?: EInvoicePrint | null } | null;
}

export const creditNoteLines = ({ note, invoice, language, t }: Pick<CreditNoteReportProps, 'note' | 'invoice' | 'language' | 't'>): ReportLine[] => {
  const money = (v: string) => formatMoney(v, invoice.currency, language);
  const lines: ReportLine[] = [
    { label: t('reports.credit_note.number'), value: note.credit_number },
    ...(note.created_at ? [{ label: t('invoice.date'), value: formatLongInstant(note.created_at, language) }] : []),
    { label: t('reports.receipt.invoice'), value: invoice.invoice_number ?? t('invoice.draft') },
    { label: t('invoice.reason'), value: note.reason },
  ];
  if (Number(note.patient_amount) > 0) lines.push({ label: t('creditNote.patient_amount'), value: money(note.patient_amount) });
  if (Number(note.insurer_amount) > 0) lines.push({ label: t('creditNote.insurer_amount'), value: money(note.insurer_amount) });
  const tax = Number(note.patient_tax) + Number(note.insurer_tax);
  if (tax > 0) lines.push({ label: t('invoice.tax', { rate: localDigits(invoice.vat_rate, language === 'ar') }), value: money(String(tax)) });
  lines.push({ label: t('reports.credit_note.total'), value: money(String(Number(note.patient_amount) + Number(note.insurer_amount))) });
  return lines;
};

/** The VAT-by-rate rows of an e-invoice credit note: the signed document's own subtotals, or - Phase 1 - the whole note at the invoice's rate (zero when it carries no VAT). */
export const creditNoteRateRows = (props: Pick<CreditNoteReportProps, 'note' | 'invoice'>, print: EInvoicePrint | null | undefined): VatRateRow[] => {
  if (print) return print.subtotals.map((s) => ({ rate: s.rate, taxable: s.taxable, vat: s.vat, exemption: s.exemption }));
  const gross = Number(props.note.patient_amount) + Number(props.note.insurer_amount);
  const tax = Number(props.note.patient_tax) + Number(props.note.insurer_tax);
  return phase1RateRows(String(gross), String(tax), props.invoice.vat_rate, tax === 0, props.invoice.currency);
};

/** 022 R12: one credit note — letterhead, number, the invoice it lowers, the reason and the amounts per share. */
export const CreditNoteReport = (props: CreditNoteReportProps) => (
  <ReportDocument
    title={props.einvoice ? props.t('reports.einvoice.credit_title') : props.t('reports.credit_note.title')}
    patient={props.patient}
    rtl={props.rtl}
    organization={props.organization}
    watermark={props.einvoice?.test ? props.t('reports.einvoice.test_document') : undefined}
  >
    {props.einvoice && sellerLines(props.einvoice.seller, props.einvoice.issuedAt, props.language, props.t).length > 0 && (
      <ReportSection title={props.t('reports.einvoice.seller')} rtl={props.rtl} lines={sellerLines(props.einvoice.seller, props.einvoice.issuedAt, props.language, props.t)} />
    )}
    {props.einvoice && buyerLines(props.einvoice.print, props.t).length > 0 && <ReportSection title={props.t('reports.einvoice.buyer')} rtl={props.rtl} lines={buyerLines(props.einvoice.print, props.t)} />}
    <ReportSection title={props.t('reports.credit_note.title')} lines={creditNoteLines(props)} rtl={props.rtl} />
    {props.einvoice?.print && <EInvoiceLinesTable print={props.einvoice.print} currency={props.invoice.currency} language={props.language} rtl={props.rtl} t={props.t} />}
    {props.einvoice && <ReportSection title={props.t('reports.einvoice.vat_by_rate')} rtl={props.rtl} lines={rateLines(creditNoteRateRows(props, props.einvoice.print), props.invoice.currency, props.language, props.t)} />}
    {props.einvoice && <EInvoiceQr qr={props.einvoice.qr} scan={props.t('reports.einvoice.scan')} test={props.einvoice.test ? props.t('reports.einvoice.test_document') : null} rtl={props.rtl} />}
  </ReportDocument>
);

export const buildCreditNoteReportBlob = (props: CreditNoteReportProps) => renderPdfBlob(<CreditNoteReport {...props} />);
