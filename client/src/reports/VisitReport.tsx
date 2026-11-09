import { View } from '@react-pdf/renderer';
import { Text } from './RtlText';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { buildVisitReportSections, type VisitReportSource } from './builders';
import { renderPdfBlob } from './pdf';
import type { PermissionCheck } from './sections';

export interface VisitReportProps {
  source: VisitReportSource;
  can: PermissionCheck;
  rtl: boolean;
  t: (key: string) => string;
}

/** FR-084 — the visit summary report: complaint, intake, findings, procedures, plan, follow-up.
 * Only sections `can` grants are included (FR-085). */
export const VisitReport = ({ source, can, rtl, t }: VisitReportProps) => {
  const sections = buildVisitReportSections(source, can);
  return (
    <ReportDocument title={t('reports.visit.title')} patient={source.patient} rtl={rtl} notation={source.notation} metaLines={source.metaLines} clinicLetterhead>
      {source.complaint && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('reports.visit.complaint')}</Text>
          <Text>{source.complaint}</Text>
        </View>
      )}
      <ReportSection title={t('reports.visit.intake')} lines={sections.intake} rtl={rtl} />
      <ReportSection title={t('reports.visit.findings')} lines={sections.findings} rtl={rtl} />
      <ReportSection title={t('reports.visit.procedures')} lines={sections.procedures} rtl={rtl} />
      <ReportSection title={t('reports.visit.plan')} lines={sections.plan} rtl={rtl} />
      <ReportSection title={t('reports.visit.follow_up')} lines={sections.followUp} rtl={rtl} />
      {sections.prescriptions && sections.prescriptions.length > 0 && <ReportSection title={t('reports.visit.prescriptions')} lines={sections.prescriptions} rtl={rtl} />}
    </ReportDocument>
  );
};

export const buildVisitReportBlob = (props: VisitReportProps) => renderPdfBlob(<VisitReport {...props} />);
