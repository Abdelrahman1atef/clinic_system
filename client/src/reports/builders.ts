import { filterSections, type PermissionCheck } from './sections';

/** Shared across every report (data-model.md PatientHeaderInfo). */
export interface ReportPatientHeader {
  id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
}

export interface ReportLine {
  label: string;
  value: string;
}

// ---- Chart report (US13) --------------------------------------------------------------------

export interface ChartReportSource {
  patient: ReportPatientHeader;
  chartImage?: string; // data URL (PNG) from utils/svgImage.ts, never mirrored
  conditions: ReportLine[];
  existingWork: ReportLine[];
  plannedWork: ReportLine[];
  findings: ReportLine[];
}

export interface ChartReportSections {
  conditions?: ReportLine[];
  existingWork?: ReportLine[];
  plannedWork?: ReportLine[];
  findings?: ReportLine[];
}

/** FR-084/FR-085 — the chart report keeps only sections the viewer may read. */
export const buildChartReportSections = (source: ChartReportSource, can: PermissionCheck): ChartReportSections =>
  filterSections<ChartReportSections>(
    {
      conditions: { permission: ['dental_chart', 'read'], data: source.conditions },
      existingWork: { permission: ['dental_chart', 'read'], data: source.existingWork },
      plannedWork: { permission: ['treatment_plans', 'read'], data: source.plannedWork },
      findings: { permission: ['encounters', 'record_findings'], data: source.findings },
    },
    can
  );

// ---- Perio exam report (US13) ----------------------------------------------------------------

export interface PerioReportSource {
  patient: ReportPatientHeader;
  graphImage?: string; // data URL (PNG) from utils/svgImage.ts
  readings: ReportLine[];
  summary: ReportLine[];
  staging: ReportLine[];
  recall: ReportLine[];
  comparison?: ReportLine[];
}

export interface PerioReportSections {
  readings?: ReportLine[];
  summary?: ReportLine[];
  staging?: ReportLine[];
  recall?: ReportLine[];
  comparison?: ReportLine[];
}

export const buildPerioReportSections = (source: PerioReportSource, can: PermissionCheck): PerioReportSections =>
  filterSections<PerioReportSections>(
    {
      readings: { permission: ['perio_chart', 'read'], data: source.readings },
      summary: { permission: ['perio_chart', 'read'], data: source.summary },
      staging: { permission: ['perio_chart', 'analyze'], data: source.staging },
      recall: { permission: ['perio_chart', 'read'], data: source.recall },
      ...(source.comparison ? { comparison: { permission: ['perio_chart', 'read'] as const, data: source.comparison } } : {}),
    },
    can
  );

// ---- Visit report (US13) ----------------------------------------------------------------------

export interface VisitReportSource {
  patient: ReportPatientHeader;
  intake: ReportLine[];
  findings: ReportLine[];
  procedures: ReportLine[];
  plan: ReportLine[];
  followUp: ReportLine[];
  complaint?: string;
}

export interface VisitReportSections {
  intake?: ReportLine[];
  findings?: ReportLine[];
  procedures?: ReportLine[];
  plan?: ReportLine[];
  followUp?: ReportLine[];
}

export const buildVisitReportSections = (source: VisitReportSource, can: PermissionCheck): VisitReportSections =>
  filterSections<VisitReportSections>(
    {
      intake: { permission: ['encounters', 'record_intake'], data: source.intake },
      findings: { permission: ['encounters', 'record_findings'], data: source.findings },
      procedures: { permission: ['dental_chart', 'read'], data: source.procedures },
      plan: { permission: ['treatment_plans', 'read'], data: source.plan },
      followUp: { permission: ['encounters', 'read'], data: source.followUp },
    },
    can
  );

// ---- Stability report (US13 T127, perio P21 targets) -------------------------------------------

export interface StabilityReportSource {
  patient: ReportPatientHeader;
  targets: ReportLine[];
  staging: ReportLine[];
}

export interface StabilityReportSections {
  targets?: ReportLine[];
  staging?: ReportLine[];
}

export const buildStabilityReportSections = (source: StabilityReportSource, can: PermissionCheck): StabilityReportSections =>
  filterSections<StabilityReportSections>(
    {
      targets: { permission: ['perio_chart', 'analyze'], data: source.targets },
      staging: { permission: ['perio_chart', 'analyze'], data: source.staging },
    },
    can
  );
