import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import { registerReportFonts, FONT_FAMILY } from './fonts';
import { renderPdfBlob } from './pdf';
import { EInvoiceQr } from './EInvoiceQr';
import type { QrPath } from './qr';
import type { ReportOrganizationHeader } from './builders';
import type { PaymentTicket } from '../api/payments';
import { formatMoney } from '../utils/money';
import { personName, type Translate } from '../components/billing/status';

registerReportFonts();

/** v1.63.12 (MVP §12 rule 46): 80 mm roll paper = 226.77 pt wide; the margins are 8 pt. */
export const TICKET_WIDTH = 226.77;
const MARGIN = 8;

const s = StyleSheet.create({
  page: { fontFamily: FONT_FAMILY, fontSize: 8.5, padding: MARGIN },
  pageRtl: { direction: 'rtl' as const },
  logo: { width: 48, height: 48, objectFit: 'contain' as const, alignSelf: 'center' as const, marginBottom: 3 },
  clinicName: { fontSize: 11, fontWeight: 700, textAlign: 'center' as const },
  centered: { fontSize: 8, textAlign: 'center' as const },
  title: { fontSize: 11, fontWeight: 700, textAlign: 'center' as const, marginTop: 2 },
  notTaxInvoice: { fontSize: 8.5, fontWeight: 700, textAlign: 'center' as const, marginTop: 2 },
  copyLine: { fontSize: 8.5, textAlign: 'center' as const, marginTop: 2 },
  separator: { borderBottomWidth: 0.5, borderBottomColor: '#000000', borderBottomStyle: 'dashed' as const, marginVertical: 4 },
  line: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, paddingVertical: 1 },
  lineReverse: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, paddingVertical: 1 },
  label: { flexGrow: 1, flexShrink: 1, paddingHorizontal: 2 },
  labelStart: { textAlign: 'left' as const },
  labelEnd: { textAlign: 'right' as const },
  value: { maxWidth: '60%', paddingHorizontal: 2 },
  valueStart: { textAlign: 'right' as const },
  valueEnd: { textAlign: 'left' as const },
  strong: { fontWeight: 700 },
});

type Style = (typeof s)[keyof typeof s];

export interface TicketReportProps {
  ticket: PaymentTicket;
  /** Only the logo is read from it (the names, licence and VAT number come with the ticket). */
  organization: ReportOrganizationHeader | null;
  /** The QR as a vector path; drawn only when `ticket.qr` exists. */
  qr: QrPath | null;
  /** A reprint from the invoice page says so. */
  copy?: boolean;
  rtl: boolean;
  language: string;
  t: Translate;
}

export interface TicketLine {
  label: string;
  value: string;
  strong?: boolean;
}

export interface TicketBlock {
  key: 'visit' | 'collection' | 'payment' | 'breakdown' | 'standing';
  lines: TicketLine[];
}

export interface TicketContext {
  language: string;
  t: Translate;
}

const percent = (value: string, language: string): string =>
  `${new Intl.NumberFormat(language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { maximumFractionDigits: 2 }).format(Number(value))}%`;

/** The clinic's name in both languages (the interface language first); one line when it has no Arabic name or both are the same. */
export const clinicNames = (org: PaymentTicket['organization'], rtl: boolean): string[] => {
  const names = rtl ? [org.name_ar, org.name] : [org.name, org.name_ar];
  return names.filter((n, i): n is string => !!n && names.indexOf(n) === i);
};

/** The letterhead lines under the clinic's name: the licence and the VAT number - a missing value prints nothing. */
export const letterheadLines = (org: PaymentTicket['organization'], { t }: TicketContext): string[] => [
  ...(org.license_number ? [`${t('reports.ticket.license')}: ${org.license_number}`] : []),
  ...(org.tax_id ? [`${t('reports.tax_number')}: ${org.tax_id}`] : []),
];

/**
 * The ticket's blocks below the title, in the order of rule 46: visit, collection, payment, breakdown, standing. Only the lines that exist
 * in the data are printed (no room, no ticket number, no discount line when there is none); a block without a line is left out.
 */
export const ticketBlocks = (ticket: PaymentTicket, { language, t }: TicketContext): TicketBlock[] => {
  const money = (v: string) => formatMoney(v, ticket.currency, language);
  const { payment, invoice, breakdown } = ticket;
  const refund = ticket.kind === 'refund';
  const companyOf = (c: { name: string; name_ar: string | null }) => personName(c, language);

  const visit: TicketLine[] = [];
  if (ticket.visit.ticket_number !== null && ticket.visit.ticket_number !== undefined) visit.push({ label: t('reports.ticket.ticket_number'), value: String(ticket.visit.ticket_number) });
  if (ticket.visit.room) visit.push({ label: t('reports.ticket.room'), value: ticket.visit.room });
  if (ticket.doctor) {
    visit.push({ label: t('reports.ticket.doctor'), value: personName(ticket.doctor, language) });
    if (ticket.doctor.license_number) visit.push({ label: t('reports.ticket.doctor_license'), value: ticket.doctor.license_number });
  }
  visit.push({ label: t('reports.ticket.patient'), value: personName(ticket.patient, language) }, { label: t('reports.ticket.file_number'), value: ticket.patient.patient_number });

  const collection: TicketLine[] = [{ label: t('reports.ticket.collected'), value: `${payment.collected_date} ${payment.collected_time}` }];
  if (payment.back_dated) collection.push({ label: t('reports.ticket.payment_date'), value: payment.payment_date });
  const invoiceValue = invoice.invoice_number ?? (invoice.check_in ? t('reports.ticket.check_in_fee') : '—');
  collection.push({ label: t('reports.ticket.invoice'), value: invoiceValue }, { label: t('reports.ticket.payment_number'), value: payment.payment_number });
  collection.push({ label: t('reports.ticket.received_by'), value: personName(ticket.received_by, language) });
  if (ticket.received_by.employee_number) collection.push({ label: t('reports.ticket.employee_number'), value: ticket.received_by.employee_number });

  const paymentLines: TicketLine[] = [
    { label: t('reports.ticket.method'), value: t(`payment.method.${payment.method}`) },
    // a refund is money returned to the patient
    { label: refund ? t('reports.ticket.amount_refunded') : t('reports.ticket.amount'), value: refund ? `− ${money(payment.amount)}` : money(payment.amount), strong: true },
  ];
  if (payment.reference_number) paymentLines.push({ label: t('reports.ticket.reference'), value: payment.reference_number });

  const figures: TicketLine[] = [{ label: t('reports.ticket.total'), value: money(breakdown.total) }];
  if (breakdown.discount) {
    figures.push({
      label: t('reports.ticket.discount'),
      value: breakdown.discount.type === 'percentage' ? percent(breakdown.discount.value, language) : money(breakdown.discount.value),
    });
  }
  if (breakdown.file_discount) {
    figures.push({
      label: breakdown.file_discount.company
        ? t('reports.ticket.file_discount_company', { company: companyOf(breakdown.file_discount.company) })
        : t('reports.ticket.file_discount'),
      value: percent(breakdown.file_discount.pct, language),
    });
  }
  if (breakdown.insurer) {
    figures.push({
      label: breakdown.insurer.company ? t('reports.ticket.insurer_company', { company: companyOf(breakdown.insurer.company) }) : t('reports.ticket.insurer'),
      value: money(breakdown.insurer.amount),
    });
    if (breakdown.insurer.copay_pct) figures.push({ label: t('reports.ticket.copay'), value: percent(breakdown.insurer.copay_pct, language) });
  }
  figures.push({ label: t('reports.ticket.patient_share'), value: money(breakdown.patient_share), strong: true });

  const standing: TicketLine[] = [
    { label: t('reports.ticket.paid_so_far'), value: money(ticket.standing.paid_so_far) },
    { label: t('reports.ticket.remaining'), value: money(ticket.standing.remaining), strong: true },
  ];

  const blocks: TicketBlock[] = [
    { key: 'visit', lines: visit },
    { key: 'collection', lines: collection },
    { key: 'payment', lines: paymentLines },
    { key: 'breakdown', lines: figures },
    { key: 'standing', lines: standing },
  ];
  return blocks.filter((b) => b.lines.length > 0);
};

// Heights in points for the estimate below: one printed row, the clinic's name, a separator, the QR block.
const ROW = 13;
const NAME_ROW = 16;
const TITLE_ROWS = 2;
const SEPARATOR = 10;
const LOGO = 52;
const QR_BLOCK = 112;
const SLACK = 1.25;
const MIN_HEIGHT = 160;

/**
 * react-pdf needs a page height and a roll has no fixed one: the estimate is the printed rows (letterhead, title block, every line of
 * every block, a QR block when the ticket has a QR) plus 25 % slack for a wrapped Arabic line. A longer ticket is always taller.
 */
export const ticketHeight = (ticket: PaymentTicket, options: { logo?: boolean; copy?: boolean } = {}): number => {
  const ctx: TicketContext = { language: 'en', t: (key) => key };
  const org = ticket.organization;
  const blocks = ticketBlocks(ticket, ctx);
  const lines = blocks.reduce((n, b) => n + b.lines.length, 0);
  const head = clinicNames(org, false).length * NAME_ROW + letterheadLines(org, ctx).length * ROW + (options.logo ? LOGO : 0);
  const title = (TITLE_ROWS + (options.copy ? 1 : 0)) * ROW;
  const body = lines * ROW + (blocks.length + 1) * SEPARATOR + (ticket.qr ? QR_BLOCK : 0);
  return Math.max(MIN_HEIGHT, Math.ceil((MARGIN * 2 + head + title + body) * SLACK));
};

/**
 * v1.63.12 (MVP §12 rule 46): the collection ticket - an 80 mm roll-paper *Payment receipt* (a refund: *Refund receipt*) of one payment.
 * The title and *This is not a tax invoice* are always printed in Arabic and English (the keys carry both); every other label follows
 * the interface language, right to left in Arabic.
 */
export const TicketReport = ({ ticket, organization, qr, copy = false, rtl, language, t }: TicketReportProps) => {
  const ctx: TicketContext = { language, t };
  const org = ticket.organization;
  const blocks = ticketBlocks(ticket, ctx);
  const labelStyle: Style[] = [s.label, rtl ? s.labelEnd : s.labelStart];
  const valueStyle = (strong?: boolean): Style[] => [s.value, rtl ? s.valueEnd : s.valueStart, ...(strong ? [s.strong] : [])];
  const separator = (key: string) => <View key={key} style={s.separator} />;

  return (
    <Document>
      <Page size={{ width: TICKET_WIDTH, height: ticketHeight(ticket, { logo: !!organization?.logo, copy }) }} style={rtl ? [s.page, s.pageRtl] : s.page}>
        {organization?.logo && <Image src={organization.logo} style={s.logo} />}
        {clinicNames(org, rtl).map((name) => (
          <Text key={name} style={s.clinicName}>
            {name}
          </Text>
        ))}
        {letterheadLines(org, ctx).map((line) => (
          <Text key={line} style={s.centered}>
            {line}
          </Text>
        ))}
        {separator('head')}
        <Text style={s.title}>{ticket.kind === 'refund' ? t('reports.ticket.refund_title') : t('reports.ticket.title')}</Text>
        <Text style={s.notTaxInvoice}>{t('reports.ticket.not_tax_invoice')}</Text>
        {copy && <Text style={s.copyLine}>{t('reports.ticket.copy')}</Text>}
        {blocks.map((block) => (
          <View key={block.key}>
            {separator(`sep-${block.key}`)}
            {block.lines.map((line) => (
              <View key={line.label} style={rtl ? s.lineReverse : s.line} wrap={false}>
                <Text style={labelStyle}>{line.label}</Text>
                <Text style={valueStyle(line.strong)}>{line.value}</Text>
              </View>
            ))}
          </View>
        ))}
        {ticket.qr && (
          <View>
            {separator('sep-qr')}
            <EInvoiceQr qr={qr} scan={t('reports.einvoice.scan')} test={ticket.qr.test ? t('reports.einvoice.test_document') : null} rtl={rtl} />
          </View>
        )}
      </Page>
    </Document>
  );
};

export const buildTicketReportBlob = (props: TicketReportProps) => renderPdfBlob(<TicketReport {...props} />);
