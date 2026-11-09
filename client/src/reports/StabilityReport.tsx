import { ReportDocument, ReportSection } from './ReportDocument';
import { buildStabilityReportSections, type StabilityReportSource } from './builders';
import { renderPdfBlob } from './pdf';
import type { PermissionCheck } from './sections';

export interface StabilityReportProps {
  source: StabilityReportSource;
  can: PermissionCheck;
  rtl: boolean;
  t: (key: string) => string;
}

/** US13 T127 — the stability report (P21 targets): confirmed staging/grading against the patient's
 * targets, wired from the assessment card's *Stability report* button. */
export const StabilityReport = ({ source, can, rtl, t }: StabilityReportProps) => {
  const sections = buildStabilityReportSections(source, can);
  return (
    <ReportDocument title={t('reports.stability.title')} patient={source.patient} rtl={rtl} metaLines={source.metaLines} clinicLetterhead>
      <ReportSection title={t('reports.stability.staging')} lines={sections.staging} rtl={rtl} />
      <ReportSection title={t('reports.stability.targets')} lines={sections.targets} rtl={rtl} />
    </ReportDocument>
  );
};

export const buildStabilityReportBlob = (props: StabilityReportProps) => renderPdfBlob(<StabilityReport {...props} />);
