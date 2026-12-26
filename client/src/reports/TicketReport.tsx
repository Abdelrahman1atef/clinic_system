import { TicketFooter } from './PageFooter';
import { getPrintContext } from './printContext';
import { localDigits } from './digits';
import { formatLongDay } from '../utils/date';
import { formatTime } from '../utils/formatTime';
import { Document, Page, View, Image, StyleSheet, Svg, Path } from '@react-pdf/renderer';
import { ShapedText as Text } from './RtlText';
import { registerReportFonts, FONT_FAMILY } from './fonts';
import { PRINT } from './printStandard';
import { renderPdfBlob } from './pdf';
import { textWidth } from './textWidth';
import type { QrPath } from './qr';
import type { ReportOrganizationHeader } from './builders';
import type { PaymentTicket } from '../api/payments';
import { formatMoney } from '../utils/money';
import { personName, type Translate } from '../components/billing/status';

registerReportFonts();

/** v1.63.12 (MVP §12 rule 46): 80 mm roll paper = 226.77 pt wide; the margins are the roll's own, named in `PRINT.roll`. */
export const TICKET_WIDTH = 226.77;
const MARGIN = PRINT.roll.margin;
/** The page's text size: every row of the ticket prints in it. */
const FONT_SIZE = PRINT.roll.body;
/** Each text of a row carries this padding on both sides (`label` / `value` below). */
const TEXT_PADDING = 2;
/** The value's own ceiling inside a row, as `value` sets it. */
const VALUE_MAX_PCT = 0.62;
/** The least gap the label and the value keep between them on one line. */
const ROW_GAP = 4;
/** The width of a row, in points: the roll less its margins. */
const ROW_WIDTH = TICKET_WIDTH - 2 * MARGIN;
/** The width a row's label and value share, in points: the row less each text's own padding. */
export const ROW_TEXT_WIDTH = ROW_WIDTH - 4 * TEXT_PADDING;

const s = StyleSheet.create({
  page: { fontFamily: FONT_FAMILY, fontSize: PRINT.roll.body, padding: MARGIN },
  pageRtl: { direction: 'rtl' as const },
  logo: { width: 48, height: 48, objectFit: 'contain' as const, alignSelf: 'center' as const, marginBottom: 3 },
  clinicName: { fontSize: 11, fontWeight: 700, textAlign: 'center' as const },
  centered: { fontSize: 8, textAlign: 'center' as const },
  title: { fontSize: 11, fontWeight: 700, textAlign: 'center' as const, marginTop: 2 },
  notTaxInvoice: { fontSize: PRINT.roll.body, fontWeight: 700, textAlign: 'center' as const, marginTop: 2 },
  copyLine: { fontSize: PRINT.roll.body, textAlign: 'center' as const, marginTop: 2 },
  separator: { borderBottomWidth: 0.5, borderBottomColor: '#000000', borderBottomStyle: 'dashed' as const, marginVertical: 4 },
  // A row spreads label and value to the two edges. react-pdf ignores `space-between` and `flexGrow` under `direction: rtl` (rows bunched against one edge in
  // both Arabic prints), so the row's container is always left-to-right: the Arabic one is the mirror (`row-reverse`: label at the right edge, value at the
  // left) and each text carries its own direction.
  line: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, paddingVertical: PRINT.roll.rowGap, direction: 'ltr' as const },
  lineMirror: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, paddingVertical: PRINT.roll.rowGap, direction: 'ltr' as const },
  textRtl: { direction: 'rtl' as const },
  stacked: { paddingVertical: PRINT.roll.rowGap },
  label: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingHorizontal: TEXT_PADDING },
  labelStart: { textAlign: 'left' as const },
  labelEnd: { textAlign: 'right' as const },
  value: { flexShrink: 0, maxWidth: `${VALUE_MAX_PCT * 100}%`, paddingHorizontal: TEXT_PADDING },
  valueStart: { textAlign: 'right' as const },
  valueEnd: { textAlign: 'left' as const },
  full: { paddingHorizontal: 2 },
  strong: { fontWeight: 700 },
  blockHeading: { fontSize: 8, fontWeight: 700, paddingHorizontal: 2, marginBottom: 1 },
  qrBlock: { alignItems: 'center' as const, marginTop: 2 },
  qrCaption: { fontSize: 7.5, textAlign: 'center' as const, marginTop: 4 },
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
  /** A small heading over the block's rows (the patient account block's *Patient account*); a block without one prints only its rows. */
  heading?: string;
  lines: TicketLine[];
}

export interface TicketContext {
  language: string;
  t: Translate;
}

const percent = (value: string, language: string): string =>
  `${new Intl.NumberFormat(language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { maximumFractionDigits: 2 }).format(Number(value))}%`;

/** The clinic's name in both languages (the interface language first); one line when it has no Arabic name or both are the same. */
export const clinicNames = (org: Pick<PaymentTicket['organization'], 'name' | 'name_ar'>, rtl: boolean): string[] => {
  const names = rtl ? [org.name_ar, org.name] : [org.name, org.name_ar];
  return names.filter((n, i): n is string => !!n && names.indexOf(n) === i);
};

/** The letterhead lines under the clinic's name: the licence and the VAT number - a missing value prints nothing. */
export const letterheadLines = (org: Partial<Pick<PaymentTicket['organization'], 'license_number' | 'tax_id'>>, { t }: TicketContext): string[] => [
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
  if (ticket.visit.ticket_number !== null && ticket.visit.ticket_number !== undefined) visit.push({ label: t('reports.ticket.ticket_number'), value: localDigits(String(ticket.visit.ticket_number), language === 'ar') });
  if (ticket.visit.room) visit.push({ label: t('reports.ticket.room'), value: ticket.visit.room });
  if (ticket.doctor) {
    visit.push({ label: t('reports.ticket.doctor'), value: personName(ticket.doctor, language) });
    if (ticket.doctor.license_number) visit.push({ label: t('reports.ticket.doctor_license'), value: ticket.doctor.license_number });
  }
  visit.push({ label: t('reports.ticket.patient'), value: personName(ticket.patient, language) }, { label: t('reports.ticket.file_number'), value: ticket.patient.patient_number });

  const collection: TicketLine[] = [{ label: t('reports.ticket.collected'), value: `${formatLongDay(payment.collected_date, language)} ${localDigits(formatTime(payment.collected_time, getPrintContext()?.timeFormat ?? '12h', { am: t('common.am'), pm: t('common.pm') }), language === 'ar')}` }];
  if (payment.back_dated) collection.push({ label: t('reports.ticket.payment_date'), value: formatLongDay(payment.payment_date, language) });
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

  // the patient's account as a ledger: what the invoice put on him (his share), what he has paid by now (this payment included),
  // and the balance between them. The two figures are the ticket's own (rule 46: the stored standing, so a reprint a month later
  // shows exactly the first print); the debit is the same patient share the breakdown above prints.
  const standing: TicketLine[] = [
    { label: t('reports.ticket.debit'), value: money(breakdown.patient_share) },
    { label: t('reports.ticket.credit'), value: money(ticket.standing.paid_so_far) },
    { label: t('reports.ticket.balance'), value: money(ticket.standing.remaining), strong: true },
  ];

  const blocks: TicketBlock[] = [
    { key: 'visit', lines: visit },
    { key: 'collection', lines: collection },
    { key: 'payment', lines: paymentLines },
    { key: 'breakdown', lines: figures },
    { key: 'standing', heading: t('reports.ticket.account_heading'), lines: standing },
  ];
  return blocks.filter((b) => b.lines.length > 0);
};

/**
 * Cairo's natural line box: the face declares 1.875 em and the ticket sets no `lineHeight`, so a line of text is 1.875 x its size.
 * It is the reason a row is taller than its size, and the reason the estimate is derived from `PRINT.roll` rather than tuned: a row
 * used to be counted at 17.5 pt while it drew at 18.9, so every row was 1.4 pt short and only the slack stood between a long ticket
 * and its page edge.
 */
const LINE_BOX = 1.875;
/** One printed row: the text's own line box plus the row's padding top and bottom, both taken from the standard. */
const ROW = PRINT.roll.body * LINE_BOX + 2 * PRINT.roll.rowGap;
/** One more line inside a row that wraps: the text grows by a line box, the row's padding does not grow with it. */
const WRAPPED_LINE = PRINT.roll.body * LINE_BOX;
// The remaining heights in points for the estimate below, measured on the rendered ticket: a clinic name line, a separator, the QR block.
const NAME_ROW = 21;
const NAME_CHARS = 28;
const TITLE_ROWS = 2;
const SEPARATOR = 10;
/** A block's small heading, one line above its rows. */
const HEADING = 13;
const LOGO = 52;
const QR_SIZE = 100;
const QR_BLOCK = QR_SIZE + 4 + 2 * 11 + 6;
/**
 * There is no slack factor and no flat extra: the estimate was 1.4 pt short per row and `SLACK` 1.02 with `EXTRA` 12 were what kept the
 * foot clear, so with the row height derived (above) both were paying for a drift that no longer exists. What clearance a ticket has now
 * is the conservatism of the constants below, each measured on a rendered ticket and each named with what it stands for - and it is
 * enough that a line the wrapping estimate misses by one still leaves the foot clear.
 */
const MIN_HEIGHT = 160;

const ARABIC_LETTER = /[؀-ۿ]/;

/** The weight a line's own text prints in (`strong` is the bold figures). */
const weightOf = (line: TicketLine): number => (line.strong ? 700 : 400);

/**
 * #650: a row prints on two lines - the label, then the value - only when the two texts do not both fit beside each other, and whether they fit is
 * measured with the font that prints them, in points, not counted in characters. The old rule counted them: `Insurer share - Misr Insurance` and
 * `SAR 486.60` are 149.61 pt of text in a 202.77 pt row and still broke, while a name whose glyphs are narrower could pass at the same count. When no
 * face is loaded there is nothing to measure, and the row prints as one line: the layout engine then wraps the label inside its own column and never
 * leaves the amount alone on a line of its own.
 */
export const isStacked = (line: TicketLine): boolean => {
  const label = textWidth(line.label, FONT_SIZE);
  const value = textWidth(line.value, FONT_SIZE, weightOf(line));
  if (label === null || value === null) return false;
  // a value wider than the row lets it have (its own ceiling) cannot sit beside a label either
  if (value > ROW_WIDTH * VALUE_MAX_PCT) return true;
  return label + value + ROW_GAP > ROW_TEXT_WIDTH;
};

/** How many lines of the ticket a text takes at the row's full width, measured; one line while no face is loaded. */
const wrapped = (text: string, fontWeight: number): number => {
  const width = textWidth(text, FONT_SIZE, fontWeight);
  return width === null ? 1 : Math.max(1, Math.ceil(width / ROW_TEXT_WIDTH));
};

/** How many lines of the ticket a row takes (a stacked row is its label's lines plus its value's). */
const rowHeight = (line: TicketLine): number =>
  isStacked(line) ? ROW + (wrapped(line.label, 400) + wrapped(line.value, weightOf(line)) - 1) * WRAPPED_LINE : ROW;

/** A clinic name is a rough estimate of its lines only (the height of the roll), not a decision about how it prints. */
const nameLines = (name: string): number => Math.max(1, Math.ceil(name.length / NAME_CHARS));

/**
 * react-pdf needs a page height and a roll has no fixed one: the estimate is the printed rows (letterhead, title block, every line of
 * every block, a QR block when the ticket has a QR). A longer ticket is always taller.
 *
 * The row part of that sum is derived (see `ROW`), so it is what the sheet draws. What is left is the constants below, and they do not
 * all err the same way: the separators, the letterhead lines and the QR block over-estimate, while `HEADING` at 13 is 3 pt short of
 * the 16 a heading draws and the title block is 2.7 pt short. The 34 pt a ticket has under its foot is those two effects netting out
 * rather than generosity - a sixth block that brings a heading eats 3 pt of it, which is why the constants are measured and named.
 *
 * There is no slack factor and no flat extra to put back: they were what this function used while the row height was 1.4 pt short,
 * and they are gone. The 34 pt is the same in English and in Arabic on the fullest ticket the block set can produce.
 *
 * `ROW` sizes more than a printed row - the letterhead lines, the title rows and the foot allowance use it too - so an arithmetic
 * that counts it once per printed row comes out short, and so those three are over-counted now that the row is derived. That is
 * left alone on purpose (it is part of the 34 pt) and it stops being harmless when a letterhead line, a title row or a sixth block
 * is added: then they are measured on a rendered ticket in that change. The standard's roll section carries the same condition.
 */
export const ticketHeight = (ticket: PaymentTicket, options: { logo?: boolean; copy?: boolean; language?: string; t?: Translate } = {}): number => {
  // the real labels decide which rows stack and how long the names run: the component passes its own language and translator
  const ctx: TicketContext = { language: options.language ?? 'en', t: options.t ?? ((key) => key) };
  return rollHeight(ticket.organization, ticketBlocks(ticket, ctx), ctx, { ...options, qr: !!ticket.qr });
};

type TicketOrganization = Parameters<typeof clinicNames>[0] & Parameters<typeof letterheadLines>[0];

const rollHeight = (
  org: TicketOrganization, blocks: TicketBlock[], ctx: TicketContext,
  options: { logo?: boolean; copy?: boolean; qr?: boolean },
): number => {
  const lines = blocks.reduce((n, b) => n + b.lines.reduce((m, line) => m + rowHeight(line), 0), 0);
  // a clinic name wraps over several lines when it is long (the Arabic and the English one each)
  const names = [...clinicNames(org, false), ...(org.name_ar ? [org.name_ar] : [])].filter((n, i, all) => all.indexOf(n) === i);
  const head = names.reduce((n, name) => n + nameLines(name) * NAME_ROW, 0) + letterheadLines(org, ctx).length * ROW + (options.logo ? LOGO : 0);
  const title = (TITLE_ROWS + (options.copy ? 1 : 0)) * ROW;
  const body = lines + blocks.filter((b) => b.heading).length * HEADING + (blocks.length + 1) * SEPARATOR + (options.qr ? QR_BLOCK + SEPARATOR : 0) + (getPrintContext() ? ROW : 0);
  return Math.max(MIN_HEIGHT, Math.ceil(MARGIN * 2 + head + title + body));
};

/**
 * v1.63.12 (MVP §12 rule 46): the collection ticket - an 80 mm roll-paper *Payment receipt* (a refund: *Refund receipt*) of one payment.
 * The title and *This is not a tax invoice* are always printed in Arabic and English (the keys carry both); every other label follows
 * the interface language, right to left in Arabic.
 */
export const TicketReport = ({ ticket, organization, qr, copy = false, rtl, language, t }: TicketReportProps) => {
  return rollTicket({
    org: ticket.organization, organization, qr, showQr: !!ticket.qr, testQr: ticket.qr?.test, copy, rtl, language, t,
    title: t(ticket.kind === 'refund' ? 'reports.ticket.refund_title' : 'reports.ticket.title'),
    blocks: ticketBlocks(ticket, { language, t }),
  });
};

function rollTicket({
  org, organization, qr, showQr, testQr, copy, rtl, language, t, title, blocks,
}: Omit<TicketReportProps, 'ticket'> & {
  org: TicketOrganization; showQr?: boolean; testQr?: boolean; title: string; blocks: TicketBlock[];
}) {
  const ctx = { language, t };
  const labelStyle: Style[] = [s.label, rtl ? s.labelEnd : s.labelStart, ...(rtl ? [s.textRtl] : [])];
  // a value with no Arabic letter (a date and time, an invoice number) keeps its left-to-right order inside the right-to-left ticket
  const valueStyle = (strong?: boolean, value = ''): Style[] => [s.value, rtl ? s.valueEnd : s.valueStart, ...(rtl && ARABIC_LETTER.test(value) ? [s.textRtl] : []), ...(strong ? [s.strong] : [])];
  const separator = (key: string) => <View key={key} style={s.separator} />;

  return (
    <Document>
      <Page size={{ width: TICKET_WIDTH, height: rollHeight(org, blocks, ctx, { logo: !!organization?.logo, copy, qr: showQr }) }} style={rtl ? [s.page, s.pageRtl] : s.page}>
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
        <Text style={s.title}>{title}</Text>
        <Text style={s.notTaxInvoice}>{t('reports.ticket.not_tax_invoice')}</Text>
        {copy && <Text style={s.copyLine}>{t('reports.ticket.copy')}</Text>}
        {blocks.map((block) => (
          <View key={block.key}>
            {separator(`sep-${block.key}`)}
            {block.heading && <Text style={[s.blockHeading, rtl ? s.labelEnd : s.labelStart, ...(rtl ? [s.textRtl] : [])]}>{block.heading}</Text>}
            {block.lines.map((line) =>
              isStacked(line) ? (
                // a long label / value: two lines, each the full width, the value on the value side
                <View key={line.label} style={s.stacked} wrap={false}>
                  <Text style={[s.full, rtl ? s.labelEnd : s.labelStart]}>{line.label}</Text>
                  <Text style={[s.full, rtl ? s.valueEnd : s.valueStart, ...(line.strong ? [s.strong] : [])]}>{line.value}</Text>
                </View>
              ) : (
                <View key={line.label} style={rtl ? s.lineMirror : s.line} wrap={false}>
                  <Text style={labelStyle}>{line.label}</Text>
                  <Text style={valueStyle(line.strong, line.value)}>{line.value}</Text>
                </View>
              )
            )}
          </View>
        ))}
        {showQr && (
          // the QR on its own line, centred, the caption beneath it inside the 80 mm width; the paper around the code is its quiet zone
          <View wrap={false}>
            {separator('sep-qr')}
            <View style={s.qrBlock}>
              {qr && (
                <Svg width={QR_SIZE} height={QR_SIZE} viewBox={`0 0 ${qr.size} ${qr.size}`}>
                  <Path d={qr.d} fill="#000000" />
                </Svg>
              )}
              <Text style={s.qrCaption}>{t('reports.einvoice.scan')}</Text>
              {testQr && <Text style={[s.qrCaption, s.strong]}>{t('reports.einvoice.test_document')}</Text>}
            </View>
          </View>
        )}
        <TicketFooter language={language} />
      </Page>
    </Document>
  );
}

export const buildTicketReportBlob = (props: TicketReportProps) => renderPdfBlob(<TicketReport {...props} />);

export interface VisitTicketReportProps {
  patient: { name: string; name_ar: string | null; patient_number: string };
  provider: { name: string; name_ar: string | null } | null;
  visit: { ticketNumber: number | null; room: string | null; date: string };
  /** What the patient owes at the moment it prints; `null` prints a dash. */
  amount: string | null;
  currency: string;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  language: string;
  t: Translate;
}

/**
 * The 80 mm visit ticket of one arrival: the patient, his file number and his place in the queue, and the amount he owes now -
 * printed whatever that amount is, zero included. It carries no payment, no collection number and no QR: it proves the patient is
 * in the building and where he is in the line, and the money on it is only what the desk already knows. A payment's own document
 * (*Payment receipt*, `TicketReport`) stays a different ticket for the money that actually moved.
 */
export const VisitTicketReport = ({ patient, provider, visit, amount, currency, organization, rtl, language, t }: VisitTicketReportProps) => {
  const lines: TicketLine[] = [];
  if (visit.ticketNumber !== null && visit.ticketNumber !== undefined) {
    lines.push({ label: t('reports.ticket.ticket_number'), value: localDigits(String(visit.ticketNumber), language === 'ar') });
  }
  if (visit.room) lines.push({ label: t('reports.ticket.room'), value: visit.room });
  if (provider) lines.push({ label: t('reports.ticket.doctor'), value: personName(provider, language) });
  lines.push(
    { label: t('reports.ticket.patient'), value: personName(patient, language) },
    { label: t('reports.ticket.file_number'), value: patient.patient_number },
    { label: t('reports.ticket.visit_date'), value: formatLongDay(visit.date, language) },
    { label: t('reports.ticket.amount_due'), value: amount === null ? '—' : formatMoney(amount, currency, language), strong: true },
  );
  const org = { name: organization?.name ?? '', name_ar: organization?.name_ar ?? null, tax_id: organization?.tax_id };
  return rollTicket({
    org, organization, qr: null, rtl, language, t, title: t('reports.ticket.visit_title'), blocks: [{ key: 'visit', lines }],
  });
};

export const buildVisitTicketReportBlob = (props: VisitTicketReportProps) =>
  renderPdfBlob(<VisitTicketReport {...props} />);
