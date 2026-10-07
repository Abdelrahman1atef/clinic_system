import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import { registerReportFonts, FONT_FAMILY } from './fonts';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';

registerReportFonts();

export const styles = StyleSheet.create({
  page: { fontFamily: FONT_FAMILY, fontSize: 10, padding: 28 },
  pageRtl: { direction: 'rtl' as const },
  header: { marginBottom: 12, borderBottomWidth: 1, borderBottomColor: '#cccccc', paddingBottom: 8 },
  rowReverse: { flexDirection: 'row-reverse' as const },
  row: { flexDirection: 'row' as const },
  title: { fontSize: 16, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 11, color: '#555555' },
  section: { marginTop: 10 },
  sectionTitle: { fontSize: 12, fontWeight: 600, marginBottom: 4 },
  line: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, paddingVertical: 2 },
  lineReverse: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, paddingVertical: 2 },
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
});

export interface ReportDocumentProps {
  title: string;
  /** Left out by documents that are not about one patient (the daily cash summary). */
  patient?: ReportPatientHeader;
  rtl: boolean;
  /** 022 R12: the letterhead of billing documents (name, logo, tax number); clinical reports leave it out. */
  organization?: ReportOrganizationHeader | null;
  children: React.ReactNode;
}

const patientName = (patient: ReportPatientHeader, rtl: boolean) => {
  if (rtl && patient.first_name_ar) return `${patient.first_name_ar} ${patient.last_name_ar ?? ''}`.trim();
  return `${patient.first_name} ${patient.last_name}`.trim();
};

/** Shared page shell for every report: patient header, interface direction, Cairo font (R27). */
export const ReportDocument = ({ title, patient, rtl, organization, children }: ReportDocumentProps) => (
  <Document>
    <Page size="A4" style={rtl ? [styles.page, styles.pageRtl] : styles.page}>
      {organization && (
        <View style={rtl ? styles.orgHeaderRtl : styles.orgHeader}>
          {organization.logo && <Image src={organization.logo} style={styles.orgLogo} />}
          <View>
            <Text style={styles.orgName}>{rtl && organization.name_ar ? organization.name_ar : organization.name}</Text>
            {organization.tax_id && <Text style={styles.orgTax}>{organization.tax_id_label}: {organization.tax_id}</Text>}
          </View>
        </View>
      )}
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        {patient && (
          <View style={rtl ? styles.rowReverse : styles.row}>
            <Text style={styles.subtitle}>{patientName(patient, rtl)}</Text>
            <Text style={styles.subtitle}>  —  {patient.patient_number}</Text>
          </View>
        )}
      </View>
      {children}
    </Page>
  </Document>
);

export const ReportSection = ({ title, lines, rtl }: { title: string; lines?: ReportLine[]; rtl: boolean }) => {
  if (!lines) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {lines.length === 0 ? (
        <Text style={styles.label}>—</Text>
      ) : (
        lines.map((line, i) => (
          <View key={i} style={rtl ? styles.lineReverse : styles.line}>
            <Text style={styles.label}>{line.label}</Text>
            <Text style={styles.value}>{line.value}</Text>
          </View>
        ))
      )}
    </View>
  );
};

/** Chart/graph images are drawn with the patient's right on the viewer's left and are never
 * mirrored by the document's RTL direction (US13 FR-084, research R27). */
export const ReportImage = ({ src }: { src?: string }) => (src ? <Image src={src} style={styles.chartImage} /> : null);
