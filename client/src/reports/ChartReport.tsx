import { ReportDocument, ReportSection, ReportImage } from './ReportDocument';
import { buildChartReportSections, type ChartReportSource } from './builders';
import { renderPdfBlob } from './pdf';
import type { PermissionCheck } from './sections';

export interface ChartReportProps {
  source: ChartReportSource;
  can: PermissionCheck;
  rtl: boolean;
  t: (key: string) => string;
}

/** FR-084 — the dental chart report: patient header, the chart image, conditions, existing and
 * planned work, findings. Only sections `can` grants are included (FR-085). */
export const ChartReport = ({ source, can, rtl, t }: ChartReportProps) => {
  const sections = buildChartReportSections(source, can);
  return (
    <ReportDocument title={t('reports.chart.title')} patient={source.patient} rtl={rtl} notation={source.notation}>
      <ReportImage src={source.chartImage} />
      <ReportSection title={t('reports.chart.conditions')} lines={sections.conditions} rtl={rtl} />
      <ReportSection title={t('reports.chart.existing_work')} lines={sections.existingWork} rtl={rtl} />
      <ReportSection title={t('reports.chart.planned_work')} lines={sections.plannedWork} rtl={rtl} />
      <ReportSection title={t('reports.chart.findings')} lines={sections.findings} rtl={rtl} />
    </ReportDocument>
  );
};

export const buildChartReportBlob = (props: ChartReportProps) => renderPdfBlob(<ChartReport {...props} />);
