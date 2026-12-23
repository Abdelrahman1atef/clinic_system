import { View, StyleSheet } from '@react-pdf/renderer';
import { Text } from './RtlText';
import { EInvoiceQr } from './EInvoiceQr';
import type { QrPath } from './qr';
import { buyerLines, phase1RateRows, rateLines, sellerLines, type VatRateRow } from './einvoiceLines';
import { EInvoiceLinesTable } from './EInvoiceLinesTable';
import type { EInvoicePrint, EInvoiceSeller } from '../api/einvoicing';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { PRINT, wrapFootLine } from './printStandard';
import { localDigits } from './digits';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import type { Invoice } from '../api/invoices';
import { formatMoney } from '../utils/money';
import { formatLongDay } from '../utils/date';
import { printLabelMode, toothLabelOf, type LabelMode } from '../components/dental/teeth';
import { lineDescription, type Translate } from '../components/billing/status';

/** The invoice prints A4: the width a foot line has, between the page's margins, before it has to break. */
const ANCHOR_WIDTH = 595.28 - 2 * PRINT.margin;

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

/**
 * The invoice's line table: a wide description and a column per figure. The figures need the width of a formatted amount at the body size - a money column
 * narrower than its own text pushed the amount into its neighbour (the Arabic table printed every amount against the next column's rule). The figures are
 * end-aligned in both languages: the digits of a number run left to right, so their units place is their right edge.
 */
const cols = StyleSheet.create({
  desc: { flex: 3.4, paddingHorizontal: 3 },
  tooth: { flex: 0.8, paddingHorizontal: 3 },
  qty: { flex: 0.6, paddingHorizontal: 3 },
  unit: { flex: 1.7, paddingHorizontal: 3 },
  discount: { flex: 1.6, paddingHorizontal: 3 },
  net: { flex: 1.7, paddingHorizontal: 3 },
  vat: { flex: 1.5, paddingHorizontal: 3 },
  figure: { textAlign: 'right' as const, fontSize: PRINT.type.table },
  head: { fontSize: PRINT.type.small, fontWeight: 600 },
});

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
  /**
   * The foot of the invoice: the clinic's own legal identity - the name it prints under, its tax registration and, when the clinic has filled them in, its
   * address, its phone and its payment instruction - and, on an e-invoice, the QR the tax authority reads. An invoice still carries no signature.
   */
  const clinicName = organization ? (rtl && organization.name_ar ? organization.name_ar : organization.name) : null;
  /**
   * The clinic's own details under its name: the address, the phone and the payment line, one line each. A blank field prints nothing at all, so a clinic that has
   * filled none of them prints exactly the foot it printed before.
   */
  /**
   * The phone is the one line that is not Arabic text: it is digits grouped by spaces, and in a right-to-left paragraph the groups come out in the opposite order
   * ("0100 123 4567" prints as "4567 123 0100"), which is a wrong number on a clinic's own invoice. The line is laid out left to right so the groups keep the
   * order the clinic typed them in; it stays where the other lines sit.
   */
  /**
   * #466: the address and the payment line print in the document's own language, and fall back to the other one when it is
   * empty - a clinic that has filled one language keeps its foot on both documents, and a clinic that has filled both never
   * prints its Arabic address on an English invoice. A clinic with neither prints nothing, exactly as before.
   */
  const inDocumentLanguage = (plain?: string | null, arabic?: string | null) => {
    const english = (plain ?? '').trim();
    const arabicText = (arabic ?? '').trim();
    return rtl ? arabicText || english : english || arabicText;
  };
  const clinicDetails = [
    { text: inDocumentLanguage(organization?.address, organization?.address_ar), ltr: false },
    { text: organization?.phone, ltr: true },
    { text: inDocumentLanguage(organization?.payment_instructions, organization?.payment_instructions_ar), ltr: false },
  ]
    .map((line) => ({ ...line, text: (line.text ?? '').trim() }))
    .filter((line) => line.text.length > 0);
  const anchor = organization || einvoice ? (
    <View>
      {(clinicName || organization?.tax_id) && (
        <View style={rtl ? styles.rowReverse : styles.row}>
          <Text style={styles.anchorLine}>
            {[clinicName, organization?.tax_id ? `${organization.tax_id_label}: ${organization.tax_id}` : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
      )}
      {clinicDetails.map((line) => (
        <View key={line.text}>
          {(line.ltr ? [line.text] : wrapFootLine(line.text, ANCHOR_WIDTH, PRINT.type.small)).map((wrapped, index) => (
            <Text key={index} style={line.ltr ? [styles.anchorLine, styles.anchorLineLtr] : styles.anchorLine}>
              {wrapped}
            </Text>
          ))}
        </View>
      ))}
      {einvoice && <EInvoiceQr qr={einvoice.qr} scan={t('reports.einvoice.scan')} test={einvoice.test ? t('reports.einvoice.test_document') : null} rtl={rtl} />}
    </View>
  ) : undefined;
  return (
    <ReportDocument
      title={`${einvoice ? t('reports.einvoice.invoice_title') : t('reports.invoice.title')} ${invoice.invoice_number ?? t('invoice.draft')}`}
      patient={patient}
      rtl={rtl}
      organization={organization}
      notation={hasTooth && !einvoice?.print ? t('reports.tooth_notation', { notation: t(`dental.label_mode.${notation}`) }) : undefined}
      watermark={einvoice?.test ? t('reports.einvoice.test_document') : undefined}
      anchor={anchor}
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
          {/* #463: the column headers repeat at the top of every page the table runs onto, so page 2 is not a column of figures with nothing naming
              them. `fixed` repeats the row without taking flow space, and it keeps the widths the data rows use: the same `cols` entries and the same
              `tableHead` / `tableHeadRtl` container. */}
          <View style={rtl ? styles.tableHeadRtl : styles.tableHead} wrap={false} fixed>
            <Text style={[cols.desc, cols.head]}>{t('invoice.description')}</Text>
            {hasTooth && <Text style={[cols.tooth, cols.head]}>{t('invoice.tooth')}</Text>}
            <Text style={[cols.qty, cols.head]}>{t('invoice.quantity')}</Text>
            <Text style={[cols.unit, cols.head, cols.figure]}>{t('invoice.unit_price')}</Text>
            <Text style={[cols.discount, cols.head, cols.figure]}>{t('invoice.discount')}</Text>
            <Text style={[cols.net, cols.head, cols.figure]}>{t('invoice.net')}</Text>
            <Text style={[cols.vat, cols.head, cols.figure]}>{t('invoice.vat')}</Text>
          </View>
          {invoice.items.map((item) => (
            <View key={item.id} style={row} wrap={false}>
              <Text style={[cols.desc, { fontSize: PRINT.type.table }]}>{lineDescription(item, invoice.encounter?.visit_category, t)}</Text>
              {hasTooth && <Text style={[cols.tooth, cols.figure]}>{item.tooth_number != null ? toothLabelOf(item.tooth_number, notation) : '—'}</Text>}
              <Text style={[cols.qty, cols.figure]}>{localDigits(String(item.quantity), rtl)}</Text>
              <Text style={[cols.unit, cols.figure]}>{money(item.unit_price)}</Text>
              <Text style={[cols.discount, cols.figure]}>{Number(item.discount) > 0 ? `-${money(item.discount)}` : '—'}</Text>
              <Text style={[cols.net, cols.figure]}>{money(item.total)}</Text>
              <Text style={[cols.vat, cols.figure]}>{item.vat_exempt ? t('invoice.exempt') : money(String(Number(item.patient_tax) + Number(item.insurer_tax)))}</Text>
            </View>
          ))}
        </View>
      </View>
      )}
      {einvoice && <ReportSection title={t('reports.einvoice.vat_by_rate')} rtl={rtl} lines={rateLines(invoiceRateRows(invoice, einvoice.print), invoice.currency, language, t)} />}
      {/* 062 (tranche 7): the totals, the VAT note and the QR are one block that is never split - a short invoice with the e-invoice blocks no longer leaves the patient balance and the note alone on a second page */}
      <View wrap={false}>
        <ReportSection title={t('invoice.totals')} lines={invoiceTotalLines(invoice, language, t)} rtl={rtl} variant="totals" />
        {einvoice && <Text style={{ fontSize: 8, marginTop: 6 }}>{t('reports.einvoice.includes_vat')}</Text>}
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
