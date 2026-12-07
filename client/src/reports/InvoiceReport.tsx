import { View } from '@react-pdf/renderer';
import { Text } from './RtlText';
import { EInvoiceQr } from './EInvoiceQr';
import type { QrPath } from './qr';
import { buyerLines, phase1RateRows, rateLines, sellerLines, type VatRateRow } from './einvoiceLines';
import { EInvoiceLinesTable } from './EInvoiceLinesTable';
import type { EInvoicePrint, EInvoiceSeller } from '../api/einvoicing';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { localDigits } from './digits';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import type { Invoice } from '../api/invoices';
import { formatMoney } from '../utils/money';
import { formatLongDay } from '../utils/date';
import { printLabelMode, toothLabelOf, type LabelMode } from '../components/dental/teeth';
import { lineDescription, type Translate } from '../components/billing/status';

export interface InvoiceReportProps {
  invoice: Invoice;
  patient: ReportPatientHeader;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  /** Interface language code (digits and currency format). */
  language: string;
  t: Translate;
  /** FR-010a: the clinic notation of the tooth column (the user's choice; Palmer prints as FDI). */
  toothMode?: LabelMode;
  /** 063: the e-invoice's QR (Phase 2) and its state - without it the print is exactly the pre-e-invoicing print. */
  einvoice?: { qr: QrPath | null; test: boolean; seller?: EInvoiceSeller | null; issuedAt?: string; print?: EInvoicePrint | null } | null;
}

/** The lines of the totals block: what was billed, the tax, and what the patient and the insurer owe. */
export const invoiceTotalLines = (invoice: Invoice, language: string, t: (key: string) => string): ReportLine[] => {
  const money = (v: string) => formatMoney(v, invoice.currency, language);
  const lines: ReportLine[] = [
    { label: t('invoice.subtotal'), value: money(invoice.subtotal) },
    // Audit FIN-05 (C5-04): the invoice discount is printed, so subtotal, discount, VAT and total add up on paper.
    ...(Number(invoice.discount_amount) > 0 ? [{ label: t('invoice.discount'), value: `-${money(invoice.discount_amount)}` }] : []),
    { label: t('reports.invoice.tax'), value: money(invoice.tax_amount) },
    { label: t('invoice.total'), value: money(invoice.total) },
    { label: t('invoice.patient_total'), value: money(invoice.patient_total) },
    { label: t('reports.invoice.paid'), value: money(invoice.patient_paid) },
    { label: t('invoice.patient_balance'), value: money(invoice.patient_balance) },
  ];
  if (Number(invoice.insurer_total) > 0) {
    lines.push({ label: t('invoice.insurer_total'), value: money(invoice.insurer_total) }, { label: t('invoice.insurer_balance'), value: money(invoice.insurer_balance) });
  }
  return lines;
};

/** The VAT-by-rate rows of an e-invoice print: the signed document's own subtotals, or - Phase 1, no signed breakdown - the whole invoice at its rate. */
export const invoiceRateRows = (invoice: Invoice, print: EInvoicePrint | null | undefined): VatRateRow[] =>
  print
    ? print.subtotals.map((s) => ({ rate: s.rate, taxable: s.taxable, vat: s.vat, exemption: s.exemption }))
    : phase1RateRows(invoice.total, invoice.tax_amount, invoice.vat_rate, invoice.vat_exempt_reason === 'citizen', invoice.currency);

/** 022 R12: the invoice — letterhead, number and dates, the lines with their VAT, and the totals. Bilingual, RTL in Arabic. */
export const InvoiceReport = ({ invoice, patient, organization, rtl, language, t, einvoice, toothMode = 'universal' }: InvoiceReportProps) => {
  const money = (v: string) => formatMoney(v, invoice.currency, language);
  const row = rtl ? styles.tableRowRtl : styles.tableRow;
  const hasTooth = invoice.items.some((item) => item.tooth_number != null);
  const notation = printLabelMode(toothMode);
  return (
    <ReportDocument
      title={`${einvoice ? t('reports.einvoice.invoice_title') : t('reports.invoice.title')} ${invoice.invoice_number ?? t('invoice.draft')}`}
      patient={patient}
      rtl={rtl}
      organization={organization}
      notation={hasTooth && !einvoice?.print ? t('reports.tooth_notation', { notation: t(`dental.label_mode.${notation}`) }) : undefined}
      watermark={einvoice?.test ? t('reports.einvoice.test_document') : undefined}
    >
      {einvoice && sellerLines(einvoice.seller, einvoice.issuedAt, language, t).length > 0 && (
        <ReportSection title={t('reports.einvoice.seller')} rtl={rtl} lines={sellerLines(einvoice.seller, einvoice.issuedAt, language, t)} />
      )}
      <ReportSection
        title={t('invoice.details')}
        rtl={rtl}
        lines={[
          { label: t('invoice.date'), value: formatLongDay(invoice.invoice_date, language) },
          { label: t('invoice.due_date'), value: invoice.due_date ? formatLongDay(invoice.due_date, language) : '—' },
          { label: t('invoice.status_label'), value: t(`invoice.status.${invoice.status}`) },
        ]}
      />
      {einvoice && buyerLines(einvoice.print, t).length > 0 && <ReportSection title={t('reports.einvoice.buyer')} rtl={rtl} lines={buyerLines(einvoice.print, t)} />}
      {einvoice?.print && <EInvoiceLinesTable print={einvoice.print} currency={invoice.currency} language={language} rtl={rtl} t={t} />}
      {!einvoice?.print && (
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('invoice.lines')}</Text>
        <View style={styles.table}>
          <View style={row}>
            <Text style={styles.cellWideHead}>{t('invoice.description')}</Text>
            {hasTooth && <Text style={styles.cellHead}>{t('invoice.tooth')}</Text>}
            <Text style={styles.cellHead}>{t('invoice.quantity')}</Text>
            <Text style={styles.cellHead}>{t('invoice.unit_price')}</Text>
            <Text style={styles.cellHead}>{t('invoice.discount')}</Text>
            <Text style={styles.cellHead}>{t('invoice.net')}</Text>
            <Text style={styles.cellHead}>{t('invoice.vat')}</Text>
          </View>
          {invoice.items.map((item) => (
            <View key={item.id} style={row}>
              <Text style={styles.cellWide}>{lineDescription(item, invoice.encounter?.visit_category, t)}</Text>
              {hasTooth && <Text style={styles.cell}>{item.tooth_number != null ? toothLabelOf(item.tooth_number, notation) : '—'}</Text>}
              <Text style={styles.cell}>{localDigits(String(item.quantity), rtl)}</Text>
              <Text style={styles.cell}>{money(item.unit_price)}</Text>
              <Text style={styles.cell}>{Number(item.discount) > 0 ? `-${money(item.discount)}` : '—'}</Text>
              <Text style={styles.cell}>{money(item.total)}</Text>
              <Text style={styles.cell}>{item.vat_exempt ? t('invoice.exempt') : money(String(Number(item.patient_tax) + Number(item.insurer_tax)))}</Text>
            </View>
          ))}
        </View>
      </View>
      )}
      {einvoice && <ReportSection title={t('reports.einvoice.vat_by_rate')} rtl={rtl} lines={rateLines(invoiceRateRows(invoice, einvoice.print), invoice.currency, language, t)} />}
      {/* 062 (tranche 7): the totals, the VAT note and the QR are one block that is never split - a short invoice with the e-invoice blocks no longer leaves the patient balance and the note alone on a second page */}
      <View wrap={false}>
        <ReportSection title={t('invoice.totals')} lines={invoiceTotalLines(invoice, language, t)} rtl={rtl} />
        {einvoice && <Text style={{ fontSize: 8, marginTop: 6 }}>{t('reports.einvoice.includes_vat')}</Text>}
        {einvoice && <EInvoiceQr qr={einvoice.qr} scan={t('reports.einvoice.scan')} test={einvoice.test ? t('reports.einvoice.test_document') : null} rtl={rtl} />}
      </View>
      {invoice.consultation_invoice && (
        <View wrap={false} style={styles.section}>
          <Text>{t('billing.separate_consultation')}</Text>
          <ReportSection title={t('invoice.checkin')} rtl={rtl} lines={[
            { label: t('invoice.number'), value: invoice.consultation_invoice.invoice_number ?? t('invoice.draft') },
            { label: t('invoice.status_label'), value: t(`invoice.status.${invoice.consultation_invoice.status}`) },
            { label: t('invoice.total'), value: money(invoice.consultation_invoice.total) },
            ...(invoice.consultation_invoice.patient_paid !== null ? [{ label: t('reports.invoice.paid'), value: money(invoice.consultation_invoice.patient_paid) }] : []),
            { label: t('invoice.patient_balance'), value: money(invoice.consultation_invoice.patient_balance) },
          ]} />
        </View>
      )}
    </ReportDocument>
  );
};

export const buildInvoiceReportBlob = (props: InvoiceReportProps) => renderPdfBlob(<InvoiceReport {...props} />);
