import { Document, Page, View, Image, StyleSheet } from '@react-pdf/renderer';
import { RtlProvider, Text } from './RtlText';
import { registerReportFonts, FONT_FAMILY } from './fonts';
import { PageFooter, FOOTER_ROOM } from './PageFooter';
import { getPrintContext } from './printContext';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';

registerReportFonts();

export const styles = StyleSheet.create({
  page: { fontFamily: FONT_FAMILY, fontSize: 10, padding: 28, paddingBottom: 28 + FOOTER_ROOM },
  // direction rtl for the page and every paragraph right-aligned by default (react-pdf passes text alignment down; a cell that must sit elsewhere says so)
  pageRtl: { direction: 'rtl' as const, textAlign: 'right' as const },
  pageCompact: { lineHeight: 1.4 },
  header: { marginBottom: 12, borderBottomWidth: 1, borderBottomColor: '#cccccc', paddingBottom: 8 },
  rowReverse: { flexDirection: 'row-reverse' as const },
  row: { flexDirection: 'row' as const },
  title: { fontSize: 16, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 11, color: '#555555' },
  patientNumber: { marginHorizontal: 6 },
  section: { marginTop: 10 },
  sectionTitle: { fontSize: 12, fontWeight: 600, marginBottom: 4 },
  line: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, paddingVertical: 2 },
  lineReverse: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, paddingVertical: 2 },
  paragraphLine: { fontWeight: 500, paddingVertical: 2 },
  label: { color: '#555555' },
  value: { fontWeight: 500 },
  // chart/graph images keep the patient's right on the viewer's left regardless of document direction (US13).
  chartImage: { width: '100%', marginVertical: 8 },
  // 022 R12: the organisation's letterhead on billing documents.
  orgHeader: { flexDirection: 'row' as const, alignItems: 'center' as const, marginBottom: 8 },
  orgHeaderRtl: { flexDirection: 'row-reverse' as const, alignItems: 'center' as const, marginBottom: 8 },
  orgLogo: { width: 40, height: 40, marginHorizontal: 8, objectFit: 'contain' as const },
  orgName: { fontSize: 13, fontWeight: 700 },
  orgTax: { fontSize: 9, color: '#555555' },
  table: { marginTop: 6 },
  tableRow: { flexDirection: 'row' as const, paddingVertical: 2, borderBottomWidth: 0.5, borderBottomColor: '#dddddd' },
  tableRowRtl: { flexDirection: 'row-reverse' as const, paddingVertical: 2, borderBottomWidth: 0.5, borderBottomColor: '#dddddd' },
  cellWide: { flex: 3 },
  cell: { flex: 1 },
  cellHead: { flex: 1, fontWeight: 600 },
  cellWideHead: { flex: 3, fontWeight: 600 },
  total: { fontWeight: 700 },
  // 025 R9: business-report tables — a narrower print for wide tables, the label column twice as wide, Arabic cells right-aligned.
  tableCompact: { fontSize: 8 },
  cellLabel: { flex: 2 },
  cellRtl: { textAlign: 'right' as const },
  tableNote: { fontSize: 8, color: '#555555', marginTop: 3 },
  // 053 (MVP v1.51 §28 RX15): an A5 page has narrower margins; a cancelled document is reprinted under a large mark.
  // 062 (tranche 4, the A5 prescription): the tighter print of an A5 page - a one-medicine prescription with its prescriber, boxes and QR is meant to fit one page
  headerA5: { marginBottom: 5, borderBottomWidth: 1, borderBottomColor: '#cccccc', paddingBottom: 4 },
  titleA5: { fontSize: 13, fontWeight: 700, marginBottom: 2 },
  subtitleA5: { fontSize: 9, color: '#555555' },
  orgHeaderA5: { marginBottom: 3 },
  sectionA5: { marginTop: 5 },
  sectionTitleA5: { fontSize: 10, fontWeight: 600, marginBottom: 2 },
  lineA5: { paddingVertical: 1 },
  pageA5: { fontFamily: FONT_FAMILY, fontSize: 9, padding: 20, paddingBottom: 20 + FOOTER_ROOM },
  watermark: {
    position: 'absolute' as const, top: '42%', left: 0, right: 0, textAlign: 'center' as const, fontSize: 54, fontWeight: 700, color: '#b00020',
    opacity: 0.18, transform: 'rotate(-30deg)',
  },
});

/** 053: the paper sizes a report prints on (A4 unless a document chooses A5 — the prescription by the clinic's setting). */
export type ReportPaperSize = 'A4' | 'A5';

export interface ReportTableProps {
  title: string;
  /** Column headers in reading order (the first is the row label). */
  columns: string[];
  rows: string[][];
  /** The totals row, in bold. */
  total?: string[];
  /** A line under the table. */
  note?: string;
  rtl: boolean;
}

/** More columns than this print in the compact size. */
const COMPACT_FROM = 8;

/**
 * 025 research R9 (contracts/ui.md *BusinessReport*): a report table — the column headers, the rows and a bold totals
 * row, with `InvoiceReport`'s table styles. In Arabic the column order is reversed, so the first column (the row's label)
 * is on the right and the table reads right to left.
 */
export const ReportTable = ({ title, columns, rows, total, note, rtl }: ReportTableProps) => {
  const ordered = <T,>(cells: readonly T[]): { cell: T; index: number }[] => {
    const indexed = cells.map((cell, index) => ({ cell, index }));
    return rtl ? indexed.reverse() : indexed;
  };
  type CellStyle = (typeof styles)[keyof typeof styles];
  const cellStyle = (index: number, extra: CellStyle[] = []): CellStyle[] => [index === 0 ? styles.cellLabel : styles.cell, ...(rtl ? [styles.cellRtl] : []), ...extra];
  const tableStyle = columns.length >= COMPACT_FROM ? [styles.table, styles.tableCompact] : styles.table;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={tableStyle}>
        <View style={styles.tableRow}>
          {ordered(columns).map(({ cell, index }) => (
            <Text key={index} style={cellStyle(index, [styles.total])}>
              {cell}
            </Text>
          ))}
        </View>
        {rows.map((row, r) => (
          <View key={r} style={styles.tableRow} wrap={false}>
            {ordered(row).map(({ cell, index }) => (
              <Text key={index} style={cellStyle(index)}>
                {cell}
              </Text>
            ))}
          </View>
        ))}
        {total && (
          <View style={styles.tableRow} wrap={false}>
            {ordered(total).map(({ cell, index }) => (
              <Text key={index} style={cellStyle(index, [styles.total])}>
                {cell}
              </Text>
            ))}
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
  children: React.ReactNode;
}

/** The letterhead a clinical document without an organisation header prints: the clinic of the print context (name only - no logo or tax number are known there). */
const contextLetterhead = (): ReportOrganizationHeader | null => {
  const clinic = getPrintContext()?.clinic;
  return clinic ? { name: clinic.name, name_ar: clinic.name_ar ?? null } : null;
};

const patientName = (patient: ReportPatientHeader, rtl: boolean) => {
  if (rtl && patient.first_name_ar) return `${patient.first_name_ar} ${patient.last_name_ar ?? ''}`.trim();
  return `${patient.first_name} ${patient.last_name}`.trim();
};

/** Shared page shell for every report: patient header, interface direction, Cairo font (R27); 053: the paper size and a mark. */
export const ReportDocument = ({ title, patient, rtl, organization: given, notation, size = 'A4', watermark, footerClinic, latinDigits, clinicLetterhead, metaLines, compactLineSpacing, children }: ReportDocumentProps) => {
  const organization = given ?? (clinicLetterhead ? contextLetterhead() : null);
  const page = size === 'A5' ? styles.pageA5 : styles.page;
  return (
  <Document>
    <Page size={size} style={rtl || compactLineSpacing
      ? [page, ...(rtl ? [styles.pageRtl] : []), ...(compactLineSpacing ? [styles.pageCompact] : [])]
      : page}
    >
      <RtlProvider value={rtl}>
      {watermark && (
        <Text fixed style={styles.watermark}>
          {watermark}
        </Text>
      )}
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
        {notation && <Text style={styles.subtitle}>{notation}</Text>}
        {metaLines?.map((line) => (
          <Text key={line} style={styles.subtitle}>
            {line}
          </Text>
        ))}
      </View>
      {children}
      <PageFooter language={rtl ? 'ar' : 'en'} clinic={footerClinic} latinDigits={latinDigits} />
      </RtlProvider>
    </Page>
  </Document>
  );
};

export const ReportSection = ({ title, lines, rtl, compact = false }: { title: string; lines?: ReportLine[]; rtl: boolean; compact?: boolean }) => {
  if (!lines) return null;
  return (
    <View style={compact ? styles.sectionA5 : styles.section}>
      <Text style={compact ? styles.sectionTitleA5 : styles.sectionTitle}>{title}</Text>
      {lines.length === 0 ? (
        <Text style={styles.label}>—</Text>
      ) : (
        lines.map((line, i) =>
          // 062 FR-001 (tranche 4): a line without a label is a paragraph - in a space-between row its short text was pushed to the far margin (the consent form's hints)
          line.label === '' ? (
            <Text key={i} style={styles.paragraphLine}>
              {line.value}
            </Text>
          ) : (
            <View key={i} style={[rtl ? styles.lineReverse : styles.line, ...(compact ? [styles.lineA5] : [])]}>
              <Text style={styles.label}>{line.label}</Text>
              <Text style={styles.value}>{line.value}</Text>
            </View>
          )
        )
      )}
    </View>
  );
};

/** Chart/graph images are drawn with the patient's right on the viewer's left and are never
 * mirrored by the document's RTL direction (US13 FR-084, research R27). */
export const ReportImage = ({ src }: { src?: string }) => (src ? <Image src={src} style={styles.chartImage} /> : null);
