import { filterSections, type PermissionCheck } from './sections';
import type { PerioAssessment, PerioSummaryFigures } from '../api/perio';
import { printLabelMode, toothLabelOf, type LabelMode } from '../components/dental/teeth';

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
  /** Audit 2026-10-25 CLN-06: the tooth notation the report uses, named under the title ("Tooth numbering: FDI"). */
  notation?: string;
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
  /** Audit 2026-10-25 CLN-06: the tooth notation the report uses, named under the title. */
  notation?: string;
  graphImage?: string; // data URL (PNG) from utils/svgImage.ts
  readings: ReportLine[];
  summary: ReportLine[];
  staging: ReportLine[];
  recall: ReportLine[];
  comparison?: ReportLine[];
}

/** The perio report's readings: one line per tooth in the print notation (`printLabelMode`) with its number of sites —
 * audit 2026-10-25 CLN-02: it printed the stored Universal number as "#18". */
export const perioReadingLines = (teeth: { tooth_number: number; sites?: Record<string, unknown> | null }[], mode: LabelMode): ReportLine[] =>
  teeth.map((tooth) => ({ label: toothLabelOf(tooth.tooth_number, printLabelMode(mode)), value: `${Object.keys(tooth.sites ?? {}).length}` }));

export interface PerioReportSections {
  readings?: ReportLine[];
  summary?: ReportLine[];
  staging?: ReportLine[];
  recall?: ReportLine[];
  comparison?: ReportLine[];
}

/** 021 US13 (T127 fix): the confirmed diagnosis/stage/extent/grade as report lines. US13 scenario 1
 * ("the confirmed staging") means a suggestion that was never confirmed prints nothing — a `draft`/
 * `suggested` assessment (or none at all) yields an empty array. */
export const stagingLines = (assessment: PerioAssessment | null, t: (key: string) => string): ReportLine[] => {
  if (!assessment || assessment.status !== 'confirmed') return [];
  const lines: ReportLine[] = [];
  if (assessment.diagnosis) lines.push({ label: t('perio.assessment.diagnosis'), value: t(`perio.assessment.diagnosis_${assessment.diagnosis}`) });
  if (assessment.stage) lines.push({ label: t('perio.assessment.stage'), value: t(`perio.assessment.stage_${assessment.stage}`) });
  if (assessment.extent) lines.push({ label: t('perio.assessment.extent'), value: t(`perio.assessment.extent_${assessment.extent}`) });
  if (assessment.grade) lines.push({ label: t('perio.assessment.grade'), value: t(`perio.assessment.grade_${assessment.grade}`) });
  return lines;
};

/** 021 US13 (T127 fix): the chosen recall interval and next recall date, once the assessment has one. */
export const recallLines = (assessment: PerioAssessment | null, t: (key: string) => string): ReportLine[] => {
  if (!assessment) return [];
  const lines: ReportLine[] = [];
  if (assessment.recall_interval_months) {
    lines.push({ label: t('perio.recall.choose'), value: t(`perio.recall.months_${assessment.recall_interval_months}`) });
  }
  lines.push({ label: t('perio.recall.next_date'), value: assessment.next_recall_date ?? t('perio.recall.none') });
  return lines;
};

/** 021 US13 (T127 fix), FR-077: plaque < 20%, bleeding < 20%, no site ≥ 6 mm, no furcation involvement. */
const STABILITY_TARGETS: { key: string; met: (summary: PerioSummaryFigures) => boolean }[] = [
  { key: 'plaque', met: (s) => s.plaque_pct !== null && s.plaque_pct < 20 },
  { key: 'bleeding', met: (s) => s.bop_pct !== null && s.bop_pct < 20 },
  { key: 'deep_sites', met: (s) => s.sites_ge6 === 0 },
  { key: 'furcation', met: (s) => s.furcation_teeth === 0 },
];

/** 021 US13 (T127 fix): the stability report's fixed-target comparison, empty without a summary. */
export const targetLines = (summary: PerioSummaryFigures | null, t: (key: string) => string): ReportLine[] => {
  if (!summary) return [];
  return STABILITY_TARGETS.map(({ key, met }) => ({
    label: t(`reports.stability.target_${key}`),
    value: met(summary) ? t('reports.stability.met') : t('reports.stability.not_met'),
  }));
};

export const buildPerioReportSections = (source: PerioReportSource, can: PermissionCheck): PerioReportSections =>
  filterSections<PerioReportSections>(
    {
      readings: { permission: ['perio_chart', 'read'], data: source.readings },
      summary: { permission: ['perio_chart', 'read'], data: source.summary },
      // Staging/grading comes from the assessment (GET /perio-exams/:id/assessment is perio_chart:read, like
      // recall) — `analyze` is the Research module's advanced-analytics grant, not this.
      staging: { permission: ['perio_chart', 'read'], data: source.staging },
      recall: { permission: ['perio_chart', 'read'], data: source.recall },
      ...(source.comparison ? { comparison: { permission: ['perio_chart', 'read'] as const, data: source.comparison } } : {}),
    },
    can
  );

// ---- Visit report (US13) ----------------------------------------------------------------------

export interface VisitReportSource {
  patient: ReportPatientHeader;
  /** Audit CLN-06: the tooth numbering the lines use, named under the patient line ("Tooth numbering: FDI"). */
  notation?: string;
  intake: ReportLine[];
  findings: ReportLine[];
  procedures: ReportLine[];
  plan: ReportLine[];
  followUp: ReportLine[];
  complaint?: string;
  /** 053 (MVP v1.51 §9 rule 21): the visit's issued prescriptions, one line per drug. */
  prescriptions?: ReportLine[];
}

export interface VisitReportSections {
  intake?: ReportLine[];
  findings?: ReportLine[];
  procedures?: ReportLine[];
  plan?: ReportLine[];
  followUp?: ReportLine[];
  prescriptions?: ReportLine[];
}

export const buildVisitReportSections = (source: VisitReportSource, can: PermissionCheck): VisitReportSections =>
  filterSections<VisitReportSections>(
    {
      intake: { permission: ['encounters', 'record_intake'], data: source.intake },
      findings: { permission: ['encounters', 'record_findings'], data: source.findings },
      procedures: { permission: ['dental_chart', 'read'], data: source.procedures },
      plan: { permission: ['treatment_plans', 'read'], data: source.plan },
      followUp: { permission: ['encounters', 'read'], data: source.followUp },
      ...(source.prescriptions ? { prescriptions: { permission: ['prescriptions', 'read'] as const, data: source.prescriptions } } : {}),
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
      // A patient-friendly handout against FR-077's fixed targets — same read grant as the rest of the exam,
      // not the Research module's `analyze` grant.
      targets: { permission: ['perio_chart', 'read'], data: source.targets },
      staging: { permission: ['perio_chart', 'read'], data: source.staging },
    },
    can
  );

// ---- Organisation letterhead (022 R12) --------------------------------------------------------

/** The header of a billing document: who issues it. `logo` is a data URL (react-pdf cannot read an object URL). */
export interface ReportOrganizationHeader {
  name: string;
  name_ar?: string | null;
  tax_id?: string | null;
  /** The translated label in front of the tax number (e.g. "Tax number"). */
  tax_id_label?: string;
  logo?: string | null;
}

/** The letterhead of an organisation; `null` when there is not even a name to print. */
export const buildOrganizationHeader = (
  org: { name?: string | null; name_ar?: string | null; tax_id?: string | null } | null | undefined,
  logo: string | null | undefined,
  taxLabel: string
): ReportOrganizationHeader | null =>
  org?.name ? { name: org.name, name_ar: org.name_ar ?? null, tax_id: org.tax_id || null, tax_id_label: taxLabel, logo: logo || null } : null;
