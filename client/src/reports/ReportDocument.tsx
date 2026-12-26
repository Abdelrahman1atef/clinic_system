import { Document, Page, View, Image, StyleSheet } from '@react-pdf/renderer';
import { RtlProvider, ShapedText, Text } from './RtlText';
import { registerReportFonts, FONT_FAMILY } from './fonts';
import { PageFooter, FOOTER_ROOM } from './PageFooter';
import { getPrintContext } from './printContext';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import { textWidth } from './textWidth';
import { PRINT } from './printStandard';
import { footGap, isMeasuring, noteLayout } from './paperFit';
import { WATERMARK_BOX, WATERMARK_OPACITY } from './watermark';

export { PRINT };

registerReportFonts();


export const styles = StyleSheet.create({
  page: {
    fontFamily: FONT_FAMILY, fontSize: PRINT.type.body,
    padding: PRINT.margin, paddingBottom: PRINT.margin + FOOTER_ROOM,
  },
  // direction rtl for the page and every paragraph right-aligned by default (react-pdf passes text alignment down; a cell that must sit elsewhere says so)
  pageRtl: { direction: 'rtl' as const, textAlign: 'right' as const },
  /**
   * A5 sets its own body size, so its leading is a ratio of that size - see PRINT.a5.leading for why it is not the inherited-box number.
   *
   * It goes on a View that wraps the document's text, never on the Page: react-pdf resolves an inherited `lineHeight` again on every pagination pass (it takes the
   * number the parent resolved and multiplies it by the child's font size once more), so a leading on the Page grows by a factor of the type size each pass - four
   * passes turn 1.35 into 8857 pt - and text whose box is anchored to the foot of the page is drawn off the sheet. On the wrapper the value is resolved once,
   * against the A5 body size, and every text inside inherits that line box.
   */
  pageCompact: { fontSize: PRINT.a5.body, lineHeight: PRINT.a5.leading },
  header: { marginBottom: PRINT.space.xl, borderBottomWidth: 0.5, borderBottomColor: '#bbbbbb', paddingBottom: PRINT.space.md },
  rowReverse: { flexDirection: 'row-reverse' as const },
  row: { flexDirection: 'row' as const },
  title: { fontSize: PRINT.type.title, lineHeight: PRINT.leading.heading, fontWeight: 700, marginBottom: PRINT.space.xs },
  subtitle: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555' },
  patientNumber: { marginHorizontal: PRINT.space.sm },
  section: { marginTop: PRINT.space.xl },
  sectionTitle: { fontSize: PRINT.type.section, lineHeight: PRINT.leading.heading, fontWeight: 700, marginBottom: PRINT.space.sm },
  /**
   * A key-value block: bounded width, anchored at the reading start, so a label and its value are read together. The container is always left-to-right and the
   * Arabic block is its mirror (`row-reverse`): react-pdf ignores `space-between` under `direction: rtl`, which used to draw a label and its value as one run
   * with the value at the far edge of the sheet.
   */
  block: { width: PRINT.blockWidth, direction: 'ltr' as const },
  blockStart: { alignSelf: 'flex-start' as const },
  blockEnd: { alignSelf: 'flex-end' as const },
  /** A block whose values are sentences, addresses or names keeps the full content width: a fixed label column and the value beside it. */
  blockWide: { direction: 'ltr' as const, alignSelf: 'stretch' as const },
  rowWide: { flexDirection: 'row' as const, paddingVertical: 1.5, direction: 'ltr' as const },
  rowWideRtl: { flexDirection: 'row-reverse' as const, paddingVertical: 1.5, direction: 'ltr' as const },
  labelWide: { width: '32%', flexShrink: 0, color: '#555555', lineHeight: PRINT.leading.body },
  valueWide: { flexGrow: 1, flexShrink: 1, lineHeight: PRINT.leading.body, fontWeight: 500 },
  line: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, paddingVertical: 1.5, direction: 'ltr' as const },
  lineReverse: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, paddingVertical: 1.5, direction: 'ltr' as const },
  paragraphLine: { fontWeight: 400, lineHeight: PRINT.leading.body, paddingVertical: 1.5 },
  label: { color: '#555555', lineHeight: PRINT.leading.body, flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  value: { width: PRINT.valueWidth, flexShrink: 0, lineHeight: PRINT.leading.body, fontWeight: 500 },
  // a blank fills the value column: the row's height comes from its label, so the rule stretches to the row and adds no height of its own
  rule: { width: PRINT.valueWidth, flexShrink: 0, alignSelf: 'stretch' as const, borderBottomWidth: 0.5, borderBottomColor: '#555555' },
  ruleWide: { flexGrow: 1, flexShrink: 1, alignSelf: 'stretch' as const, borderBottomWidth: 0.5, borderBottomColor: '#555555' },
  valueStart: { textAlign: 'left' as const },
  valueEnd: { textAlign: 'right' as const },
  valueRtl: { textAlign: 'right' as const },
  // chart/graph images keep the patient's right on the viewer's left regardless of document direction (US13).
  chartImage: { width: '100%', marginVertical: PRINT.space.lg },
  // 022 R12: the organisation's letterhead on billing documents.
  orgHeader: { flexDirection: 'row' as const, alignItems: 'center' as const, marginBottom: PRINT.space.md },
  orgHeaderRtl: { flexDirection: 'row-reverse' as const, alignItems: 'center' as const, marginBottom: PRINT.space.md },
  orgLogo: { width: 34, height: 34, marginHorizontal: PRINT.space.lg, objectFit: 'contain' as const },
  orgName: { fontSize: PRINT.type.org, lineHeight: PRINT.leading.heading, fontWeight: 700 },
  orgTax: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555' },
  table: { marginTop: PRINT.space.sm },
  tableHead: { flexDirection: 'row' as const, paddingVertical: PRINT.space.xs, borderBottomWidth: 0.75, borderBottomColor: '#888888' },
  tableHeadRtl: { flexDirection: 'row-reverse' as const, paddingVertical: PRINT.space.xs, borderBottomWidth: 0.75, borderBottomColor: '#888888' },
  tableRow: { flexDirection: 'row' as const, paddingVertical: 1, borderBottomWidth: 0.4, borderBottomColor: '#dddddd' },
  tableRowRtl: { flexDirection: 'row-reverse' as const, paddingVertical: 1, borderBottomWidth: 0.4, borderBottomColor: '#dddddd' },
  cellWide: { flex: 3, lineHeight: PRINT.leading.table, paddingHorizontal: 2 },
  cell: { flex: 1, lineHeight: PRINT.leading.table, paddingHorizontal: 2 },
  cellHead: { flex: 1, fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, fontWeight: 600, paddingHorizontal: 2 },
  cellWideHead: { flex: 3, fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, fontWeight: 600, paddingHorizontal: 2 },
  total: { fontWeight: 700 },
  // 025 R9: business-report tables — a narrower print for wide tables, the label column twice as wide, Arabic cells right-aligned.
  tableCompact: { fontSize: PRINT.type.tableSmall, lineHeight: PRINT.leading.small },
  cellLabel: { flex: 2, lineHeight: PRINT.leading.table, paddingHorizontal: 2 },
  cellRtl: { textAlign: 'right' as const },
  cellEnd: { textAlign: 'right' as const },
  cellStart: { textAlign: 'left' as const },
  tableNote: { fontSize: PRINT.type.small, color: '#555555', marginTop: 3 },
  /**
   * The foot of the last page. The page is a column: everything the document says flows from the top, this spacer takes whatever room is left, and the anchor block
   * sits under it. A short document is never stretched to fill the sheet - the white space between the content and the anchor is the slack, and the anchor closes it.
   */
  anchorSpacer: { flexGrow: 1 },
  anchor: { borderTopWidth: 0.5, borderTopColor: '#bbbbbb', paddingTop: PRINT.space.md, marginTop: PRINT.space.lg },
  anchorLine: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555' },
  /** A foot line that is not prose - the clinic's phone: digits grouped by spaces, laid out left to right so the groups keep their order on an Arabic page. */
  anchorLineLtr: { direction: 'ltr' as const },
  // A totals block closes the figures of a document: no rules between its rows, one rule above the final total, and that row in bold (#650).
  // The block itself carries no rule - a rule at its top would be a second one, and it drew the eye to the first row rather than to the total.
  totalsBlock: { paddingTop: PRINT.space.xs, marginTop: PRINT.space.xs },
  totalRule: { borderTopWidth: 0.75, borderTopColor: '#888888', paddingTop: PRINT.space.xs },
  // 053 (MVP v1.51 §28 RX15): an A5 page has narrower margins; a cancelled document is reprinted under a large mark.
  // 062 (tranche 4, the A5 prescription): the tighter print of an A5 page - a one-medicine prescription with its prescriber, boxes and QR is meant to fit one page
  headerA5: { marginBottom: PRINT.space.lg, borderBottomWidth: 0.5, borderBottomColor: '#bbbbbb', paddingBottom: PRINT.space.sm },
  titleA5: { fontSize: PRINT.a5.title, lineHeight: PRINT.leading.heading, fontWeight: 700, marginBottom: PRINT.space.xs },
  subtitleA5: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555' },
  orgHeaderA5: { marginBottom: PRINT.space.xs },
  sectionA5: { marginTop: PRINT.space.lg },
  sectionTitleA5: { fontSize: PRINT.a5.section, lineHeight: PRINT.leading.heading, fontWeight: 700, marginBottom: PRINT.space.xs },
  lineA5: { paddingVertical: 1 },
  // the gap between a label and its value sits on the label's inner edge only, so a label at the page margin touches it (the harness's margin rule) and a value keeps its own edge
  gapLtr: { paddingRight: PRINT.space.md },
  gapRtl: { paddingLeft: PRINT.space.md },
  pageA5: {
    fontFamily: FONT_FAMILY, fontSize: PRINT.a5.body,
    padding: PRINT.a5.margin, paddingBottom: PRINT.a5.margin + FOOTER_ROOM,
  },
  watermark: {
    position: 'absolute' as const, top: '42%', left: 0, right: 0, textAlign: 'center' as const, fontSize: 54, fontWeight: 700, color: '#b00020',
    opacity: 0.18, transform: 'rotate(-30deg)',
  },
  /**
   * #535: the clinic's logo behind the content, in the band `reports/watermark.ts` places it in. Its opacity is the logo's own
   * (derived from how dark the logo is), so a pale logo is not lost and a black one is not a slab; it is never drawn on a page that
   * already carries a state label - the mark of a cancelled document stays the only one.
   */
  watermarkImage: {
    position: 'absolute' as const, top: WATERMARK_BOX.top, left: WATERMARK_BOX.left, width: WATERMARK_BOX.width, height: WATERMARK_BOX.height,
    objectFit: 'contain' as const,
  },
});

/** 053: the paper sizes a report prints on (A4 unless a document chooses A5 — the prescription by the clinic's setting). */
export type ReportPaperSize = 'A4' | 'A5';

/** Rough width of one character of a label and of a value at the body size, used to size a totals panel to its content. */
const LABEL_CHAR = 5.4;
const VALUE_CHAR = 5.6;

/** A value longer than this, or a label longer than this, makes its block full width instead of the narrow key-value block. */
const WIDE_VALUE = 30;
const WIDE_LABEL = 18;

/**
 * Whether a section's rows need the full width (a label column and the value beside it) rather than the narrow block. The test
 * counts characters, and characters belong to the language, so a document that prints in both can classify the same block two
 * ways and print two different shapes: the prescription's prescriber block is wide in English (31 characters) and narrow in
 * Arabic (24). A document that prints in both therefore asks this of **both** languages and passes the answer to `ReportSection`,
 * so the two print the same block - the longer language decides.
 */
export const blockIsWide = (lines: ReportLine[]): boolean =>
  lines.some((line) => line.label !== '' && (line.value.length > WIDE_VALUE || line.label.length > WIDE_LABEL));

/**
 * #650 (variant B): the width of a totals block's two columns, measured with the font that prints them rather than counted in characters.
 *
 * The label column is the width of the longest label plus one small gap, so the value sits directly beside its label instead of at a fixed share of the
 * sheet: a character count over- and under-shoots by language (Arabic's glyphs are narrower than Latin's at the same count), and a share wide enough
 * for a long Arabic label put the number half a page away from it. The value column is the width of the longest value at the weight it prints in - the
 * final total is bold - so the column is as wide as the figures that fill it, and its end is the block's end, which is the reading margin the table
 * above ends on: the amounts stay on the money column rather than drifting toward the middle.
 *
 * `textWidth` returns null while the face is not loaded (jsdom, a unit test): the character estimate is then the fallback, so a test that never renders
 * a real font still lays a plausible block out.
 */
const totalsPanel = (labelled: ReportLine[]): { label: number; value: number } => {
  const measured = (text: string, weight: number, fallback: number): number => textWidth(text, PRINT.type.body, weight) ?? text.length * fallback;
  // The measured advance is the glyphs' own width; the drawn run carries the engine's own tracking on top of it, a few per cent wider at this size, so the
  // column takes that margin before the gap. Without it the longest label wraps, which is the one thing this column exists to prevent.
  const DRAWN = 1.12;
  const label = Math.max(...labelled.map((line) => measured(line.label, 400, LABEL_CHAR) * DRAWN), 1) + PRINT.space.xs + 2;
  const value = Math.max(...labelled.map((line, i) => measured(line.value, i === labelled.length - 1 ? 700 : 400, VALUE_CHAR) * DRAWN), 1) + 2;
  return { label: Math.round(Math.min(210, Math.max(48, label))), value: Math.round(Math.min(160, Math.max(40, value))) };
};

/** A value with no Arabic letter (a date, an amount, a code) keeps its own left-to-right order inside a right-to-left block. */
const ARABIC = /[؀-ۿ]/;

/**
 * The alignment of a value in a key-value block: inside its column, the value is aligned to the side its column ends on - right in English, and right in
 * Arabic too, because the Arabic column sits at the block's other end and a left-aligned value there parks against the far page edge instead of beside its
 * label (#577). The value's internal direction still follows its own first strong letter.
 */
const valueStyles = (value: string, rtl: boolean) => {
  const align = rtl ? styles.valueRtl : styles.valueEnd;
  return ARABIC.test(value) ? [styles.value, align, ...(rtl ? [{ direction: 'rtl' as const }] : [])] : [styles.value, align, { direction: 'ltr' as const }];
};

/**
 * A label that carries both languages in one string ("No. / الرقم"), drawn as two runs.
 *
 * The period of a Latin abbreviation at the end of a left-to-right run is a neutral character with Arabic after it, so in a
 * right-to-left paragraph the bidi algorithm gives it the paragraph's direction: "No. / الرقم" prints as ".No / الرقم", the stop
 * carried to the far side of the word. Bidi control characters cannot fix it here - this font draws U+202A, U+202C and U+200E
 * as visible marks, and a mark that is invisible but present reorders the separator too - so the Latin part is drawn as its own
 * run with its own direction, inside the label's paragraph: the stop stays with its word and the separator stays where the
 * string put it.
 */
export const pairLabel = (label: string): React.ReactNode => {
  const parts = label.split(' / ');
  if (parts.length !== 2) return label;
  // an array rather than a fragment: the parts are runs of one label, and a reader of the tree (the report tests walk it
  // without React) joins an array's parts into the same label
  return [<ShapedText key="latin" style={{ direction: 'ltr' as const }}>{parts[0]}</ShapedText>, ' / ', parts[1]];
};

export interface ReportTableProps {
  title: string;
  /** Column headers in reading order (the first is the row label). */
  columns: string[];
  rows: string[][];
  /** The totals row, in bold. */
  total?: string[];
  /** A line under the table. */
  note?: string;
  /**
   * Repeat the column headers at the top of every page the table runs onto (the same `fixed` row the statement and the
   * invoice's line table use). Set by a document whose table can cross a page break: the fragment on the next page is then
   * a table with its columns named, not a column of figures with nothing over them.
   */
  repeatHead?: boolean;
  rtl: boolean;
}

/** More columns than this print in the compact size. */
const COMPACT_FROM = 8;

/** A cell that holds a figure: digits, separators, a currency token, a percent, a minus or a dash. */
const NUMERIC = /^[\s\u00A0\u202F\-−–—%()]*[\d٠-٩][\d٠-٩.,٫٬\s\u00A0\u202F]*[\s\u00A0\u202F%]*[\p{L}.\s\u00A0]*$/u;
const isFigure = (cell: string | undefined): boolean => {
  if (cell === undefined) return false;
  const trimmed = cell.trim();
  if (trimmed === '' || trimmed === '—' || trimmed === '-') return true;
  return NUMERIC.test(trimmed);
};

/**
 * 025 research R9 (contracts/ui.md *BusinessReport*): a report table — the column headers, the rows and a bold totals
 * row, with `InvoiceReport`'s table styles. In Arabic the column order is reversed, so the first column (the row's label)
 * is on the right and the table reads right to left.
 *
 * Standard: a figure column is right-aligned in both languages (the digits of a number run left to right, so their units
 * place is their right edge, and an Arabic amount carries its currency token to the left of the digits); a text column
 * starts at the reading edge. A column whose every non-empty cell is a figure is a figure column — the table works that
 * out from its own data, so no caller has to declare it.
 */
export const ReportTable = ({ title, columns, rows, total, note, repeatHead = false, rtl }: ReportTableProps) => {
  const ordered = <T,>(cells: readonly T[]): { cell: T; index: number }[] => {
    const indexed = cells.map((cell, index) => ({ cell, index }));
    return rtl ? indexed.reverse() : indexed;
  };
  type CellStyle = (typeof styles)[keyof typeof styles];
  const figures = columns.map((_, index) => index > 0 && rows.some((row) => !isFigure(row[index])) === false);
  const cellStyle = (index: number, extra: CellStyle[] = []): CellStyle[] => [
    index === 0 ? styles.cellLabel : styles.cell,
    ...(figures[index] ? [styles.cellEnd] : rtl ? [styles.cellRtl] : []),
    ...extra,
  ];
  const tableStyle = columns.length >= COMPACT_FROM ? [styles.table, styles.tableCompact] : styles.table;
  // the header row is a plain row of the cells already put in reading order (`ordered`), never a reversed row as well
  const headStyle = styles.tableHead;
  const rowStyle = rtl ? styles.tableRowRtl : styles.tableRow;
  const dataRow = (row: readonly string[], r: number) => (
    <View key={r} style={rowStyle} wrap={false}>
      {ordered(row).map(({ cell, index }) => (
        <Text key={index} style={cellStyle(index)}>
          {cell}
        </Text>
      ))}
    </View>
  );
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={tableStyle}>
        <View style={headStyle} wrap={false} fixed={repeatHead}>
          {ordered(columns).map(({ cell, index }) => (
            <Text key={index} style={[index === 0 ? styles.cellLabel : styles.cell, ...(rtl ? [styles.cellRtl] : []), styles.total]}>
              {cell}
            </Text>
          ))}
        </View>
        {rows.slice(0, total ? Math.max(rows.length - 1, 0) : rows.length).map(dataRow)}
        {total && (
          // the totals row and the row above it are one block: a page break between them left the totals of the acquisition table alone on page 2
          <View wrap={false}>
            {rows.length > 0 && dataRow(rows[rows.length - 1], rows.length - 1)}
            <View style={rowStyle} wrap={false}>
              {ordered(total).map(({ cell, index }) => (
                <Text key={index} style={cellStyle(index, [styles.total])}>
                  {cell}
                </Text>
              ))}
            </View>
          </View>
        )}
      </View>
      {note && <Text style={styles.tableNote}>{note}</Text>}
    </View>
  );
};

export interface ReportDocumentProps {
  title: string;
  /** Left out by documents that are not about one patient (the daily cash summary). */
  patient?: ReportPatientHeader;
  rtl: boolean;
  /** 022 R12: the letterhead of billing documents (name, logo, tax number); clinical reports leave it out. */
  organization?: ReportOrganizationHeader | null;
  /** Audit 2026-10-25 CLN-06: reports that show teeth name the notation they use, under the patient line. */
  notation?: string;
  /** 053 (MVP v1.51 §28 RX15): A4 by default; A5 for the prescription unless the clinic prints it on A4. */
  size?: ReportPaperSize;
  /** 062 FR-001: the name the footer shows instead of the session's clinic (the platform's invoice names the platform). */
  footerClinic?: { name: string; name_ar?: string | null };
  /** The numbers of the footer: the language's own (default) or Western digits (the prescription, planner decision of 2026-11-08). */
  latinDigits?: boolean;
  /** 053 (RX8): a large mark across every page — "CANCELLED" on a cancelled prescription's reprint. */
  watermark?: string;
  /** 062 FR-001 (tranche 4): a clinical document without its own organisation header names the session's clinic (the print context's) at the top of page 1. */
  clinicLetterhead?: boolean;
  /** 062 FR-020 to FR-023: the document's own lines under the patient line - the exam or visit date, the doctor (already formatted, localised). */
  metaLines?: string[];
  compactLineSpacing?: boolean;
  /**
   * The block pinned to the foot of the last page (the print standard, §2 "the foot"): the clinic's own identity, the e-invoice QR, a signature line where the
   * document warrants one. It is real content of the document, never filler; a document without one leaves the foot empty.
   */
  anchor?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * The letterhead a clinical document without an organisation header prints: the clinic of the print context. It carries the
 * logo and its derived opacity as well as the name (#535) - without them the watermark had nothing to draw on the five
 * clinical documents that take their letterhead from the session rather than from an organisation header.
 */
const contextLetterhead = (): ReportOrganizationHeader | null => {
  const clinic = getPrintContext()?.clinic;
  return clinic
    ? { name: clinic.name, name_ar: clinic.name_ar ?? null, logo: clinic.logo ?? null, logo_opacity: clinic.logo_opacity ?? null }
    : null;
};

const patientName = (patient: ReportPatientHeader, rtl: boolean) => {
  if (rtl && patient.first_name_ar) return `${patient.first_name_ar} ${patient.last_name_ar ?? ''}`.trim();
  return `${patient.first_name} ${patient.last_name}`.trim();
};

/** Shared page shell for every report: patient header, interface direction, Cairo font (R27); 053: the paper size and a mark. */
export const ReportDocument = ({ title, patient, rtl, organization: given, notation, size = 'A4', watermark, footerClinic, latinDigits, clinicLetterhead, metaLines, compactLineSpacing, anchor, children }: ReportDocumentProps) => {
  const organization = given ?? (clinicLetterhead ? contextLetterhead() : null);
  // #535: the clinic's logo watermarks the document unless the document already carries a state label (a cancelled prescription's
  // CANCELLED, the test-document label of an e-invoice). One mark per document; a clinic with no logo gets no mark at all.
  const logoWatermark = !watermark && organization?.logo
    ? { src: organization.logo, opacity: organization.logo_opacity ?? WATERMARK_OPACITY.fallback }
    : null;
  const page = size === 'A5' ? styles.pageA5 : styles.page;
  // the paper is the document's own size: a document's height never depends on how much content it happens to carry (#464, owner decision of 2026-12-23)
  const paper = size;
  const body = (
    <>
      {organization && (
        <View style={[rtl ? styles.orgHeaderRtl : styles.orgHeader, ...(size === 'A5' ? [styles.orgHeaderA5] : [])]}>
          {organization.logo && <Image src={organization.logo} style={styles.orgLogo} />}
          <View>
            <Text style={styles.orgName}>{rtl && organization.name_ar ? organization.name_ar : organization.name}</Text>
            {organization.tax_id && <Text style={styles.orgTax}>{organization.tax_id_label}: {organization.tax_id}</Text>}
          </View>
        </View>
      )}
      <View style={size === 'A5' ? styles.headerA5 : styles.header}>
        <Text style={size === 'A5' ? styles.titleA5 : styles.title}>{title}</Text>
        {patient && (
          <View style={rtl ? styles.rowReverse : styles.row}>
            <Text style={size === 'A5' ? styles.subtitleA5 : styles.subtitle}>{patientName(patient, rtl)}</Text>
            {/* name, dash and number are three pieces of a row (row-reverse in Arabic), so the line reads name - number in the language's own order whatever the direction of a paragraph does with a dash
                at its edge; the spaces are margins: react-pdf trims a leading space of a flex item */}
            <Text style={[size === 'A5' ? styles.subtitleA5 : styles.subtitle, styles.patientNumber]}>—</Text>
            <Text style={size === 'A5' ? styles.subtitleA5 : styles.subtitle}>{patient.patient_number}</Text>
          </View>
        )}
        {notation && <Text style={size === 'A5' ? styles.subtitleA5 : styles.subtitle}>{notation}</Text>}
        {metaLines?.map((line) => (
          <Text key={line} style={size === 'A5' ? styles.subtitleA5 : styles.subtitle}>
            {line}
          </Text>
        ))}
      </View>
      {children}
    </>
  );
  return (
  <Document onRender={(props) => noteLayout((props as { _INTERNAL__LAYOUT__DATA_?: unknown })?._INTERNAL__LAYOUT__DATA_)}>
    <Page size={paper} style={rtl ? [page, styles.pageRtl] : page}>
      <RtlProvider value={rtl}>
      {watermark && (
        <Text fixed style={styles.watermark}>
          {watermark}
        </Text>
      )}
      {logoWatermark && <Image fixed src={logoWatermark.src} style={[styles.watermarkImage, { opacity: logoWatermark.opacity }]} />}
      {compactLineSpacing ? <View style={styles.pageCompact}>{body}</View> : body}
      {!isMeasuring() && (footGap() !== null ? <View style={{ height: footGap() as number }} /> : <View style={styles.anchorSpacer} />)}
      {anchor && <View style={styles.anchor}>{anchor}</View>}
      <PageFooter language={rtl ? 'ar' : 'en'} clinic={footerClinic} latinDigits={latinDigits} />
      </RtlProvider>
    </Page>
  </Document>
  );
};

/**
 * A section of the document: a heading and its rows. A labelled row is a key-value pair inside one bounded block at the reading start (`PRINT.blockWidth`),
 * the value aligned to the block's end so a column of amounts lines up; a row without a label is a paragraph and keeps the full width.
 */
export const ReportSection = ({ title, lines, rtl, compact = false, variant = 'section', wide: givenWide }: { title: string; lines?: ReportLine[]; rtl: boolean; compact?: boolean; variant?: 'section' | 'totals'; /** The block's shape, when the document decides it for both languages (`blockIsWide`); left out, it is worked out from this language's own rows. */ wide?: boolean }) => {
  if (!lines) return null;
  const labelled = lines.filter((line) => line.label !== '');
  const paragraphs = lines.filter((line) => line.label === '');
  const totals = variant === 'totals';
  // a section sits at the reading start; a totals panel sits against the reading END - the right in English, the left in Arabic - so the two languages draw the same panel, mirrored
  const anchor = totals ? (rtl ? styles.blockStart : styles.blockEnd) : rtl ? styles.blockEnd : styles.blockStart;
  // a short value sits in the narrow block; a sentence, an address or a long name keeps the full width, so it never wraps into a column of two words
  const wide = !totals && (givenWide ?? blockIsWide(labelled));
  const heading = title !== '' ? <Text style={compact ? styles.sectionTitleA5 : styles.sectionTitle}>{title}</Text> : null;
  /**
   * #465: a totals panel is sized to its own content - the label column to the longest label, the value column to the longest amount - and the panel takes the
   * width of the two. A fixed share of the page put a long Arabic label in a sliver and wrapped it; a share wide enough for that label put the label and its
   * number half a sheet apart. The panel is anchored to the end margin in both languages, so the two documents draw the same panel, mirrored.
   */
  const panel = totals ? totalsPanel(labelled) : null;
  return (
    <View style={compact ? styles.sectionA5 : styles.section}>
      {!totals && heading}
      {lines.length === 0 && <Text style={styles.label}>—</Text>}
      {totals && panel && (
        <View style={[styles.totalsBlock, anchor, { width: panel.label + panel.value }]}>
          {heading}
          {labelled.map((line, i) => (
            <View key={i} style={[rtl ? styles.lineReverse : styles.line, ...(i === labelled.length - 1 ? [styles.totalRule] : [])]}>
              <Text style={[styles.label, { width: panel.label, flexShrink: 0 }, rtl ? styles.gapRtl : styles.gapLtr]}>{pairLabel(line.label)}</Text>
              <Text style={[...valueStyles(line.value, rtl), { width: panel.value }, ...(i === labelled.length - 1 ? [styles.total] : [])]}>{line.value}</Text>
            </View>
          ))}
        </View>
      )}
      {!totals && labelled.length > 0 && (
        <View style={wide ? [styles.blockWide] : [styles.block, ...(compact ? [{ width: PRINT.a5.blockWidth }] : []), anchor]}>
          {labelled.map((line, i) => (
            <View key={i} style={[wide ? (rtl ? styles.rowWideRtl : styles.rowWide) : rtl ? styles.lineReverse : styles.line, ...(compact ? [styles.lineA5] : [])]}>
              <Text style={[wide ? styles.labelWide : styles.label, rtl ? styles.gapRtl : styles.gapLtr]}>{pairLabel(line.label)}</Text>
              {line.rule ? (
                <View style={wide ? styles.ruleWide : styles.rule} />
              ) : (
                <Text style={wide ? [styles.valueWide, { textAlign: rtl ? ('right' as const) : ('left' as const) }] : valueStyles(line.value, rtl)}>{line.value}</Text>
              )}
            </View>
          ))}
        </View>
      )}
      {paragraphs.map((line, i) => (
        <Text key={i} style={styles.paragraphLine}>
          {line.value}
        </Text>
      ))}
    </View>
  );
};


/** Chart/graph images are drawn with the patient's right on the viewer's left and are never
 * mirrored by the document's RTL direction (US13 FR-084, research R27). */
export const ReportImage = ({ src }: { src?: string }) => (src ? <Image src={src} style={styles.chartImage} /> : null);
