import { View } from '@react-pdf/renderer';
import { ReportDocument, ReportSection, ReportImage, ReportTable } from './ReportDocument';
import { buildPerioReportSections, type PerioReportSource } from './builders';
import { renderPdfBlob } from './pdf';
import type { PermissionCheck } from './sections';

export interface PerioReportProps {
  source: PerioReportSource;
  can: PermissionCheck;
  rtl: boolean;
  t: (key: string) => string;
}

/** FR-084 — the perio exam report: graph, readings, summary, confirmed staging and recall, optional
 * comparison. Only sections `can` grants are included (FR-085). */
export const PerioReport = ({ source, can, rtl, t }: PerioReportProps) => {
  const sections = buildPerioReportSections(source, can);
  return (
    <ReportDocument title={t('reports.perio.title')} patient={source.patient} rtl={rtl} notation={source.notation} metaLines={source.metaLines} clinicLetterhead>
      <ReportImage src={source.graphImage} />
      {/* FR-021: the readings as a table with units; the plain lines only when the source has none */}
      {sections.readings && source.readingsTable ? (
        <ReportTable title={source.readingsTable.title} columns={source.readingsTable.columns} rows={source.readingsTable.rows} repeatHead rtl={rtl} />
      ) : (
        <ReportSection title={t('reports.perio.readings')} lines={sections.readings} rtl={rtl} />
      )}
      {/* the summary, the staging and the recall are one reading unit: they take the page break together, so the recall never ends up as the appointment alone on a last page (#469) */}
      <View wrap={false}>
        <ReportSection title={t('reports.perio.summary')} lines={sections.summary} rtl={rtl} />
        <ReportSection title={t('reports.perio.staging')} lines={sections.staging} rtl={rtl} />
        <ReportSection title={t('reports.perio.recall')} lines={sections.recall} rtl={rtl} />
      </View>
      {sections.comparison && <ReportSection title={t('reports.perio.comparison')} lines={sections.comparison} rtl={rtl} />}
    </ReportDocument>
  );
};

export const buildPerioReportBlob = (props: PerioReportProps) => renderPdfBlob(<PerioReport {...props} />);
