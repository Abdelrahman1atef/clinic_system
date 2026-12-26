import { filterSections, type PermissionCheck } from './sections';
import type { PerioAssessment, PerioSummaryFigures } from '../api/perio';
import type { Tooth } from '../api/dental';
import { printLabelMode, toothLabelOf, type LabelMode } from '../components/dental/teeth';
import { summarizeChart } from '../components/dental/summary';
import { workOf } from '../components/dental/work';
import { formatLongAny } from '../utils/date';
import { formatMoney } from '../utils/money';
import { localDigits } from './digits';

/** The translator the clinical documents' sources are built with (the page's `t`, with interpolation). */
export type ReportTranslate = (key: string, options?: Record<string, unknown>) => string;

/** 062 FR-020 to FR-023: the document's own date under the patient line - "Exam date: 5 November 2026" - empty when the document has none. */
export const documentDateLine = (kind: 'exam_date' | 'visit_date', day: string | null | undefined, language: string, t: ReportTranslate): string[] =>
  day ? [t(`reports.document.${kind}`, { date: formatLongAny(day, language) })] : [];

/** 062 FR-022: "Doctor: Dina Doctor" in the reader's language (the Arabic name when the language is Arabic and one is kept). */
export const doctorLine = (
  doctor: { first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null | undefined,
  language: string,
  t: ReportTranslate
): string[] => {
  if (!doctor) return [];
  const name = language === 'ar' && doctor.first_name_ar ? `${doctor.first_name_ar} ${doctor.last_name_ar ?? ''}` : `${doctor.first_name} ${doctor.last_name}`;
  return [t('reports.document.doctor', { name: name.trim() })];
};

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
  /** The row's text. A row that carries a `rule` prints no text, so its value is empty. */
  value: string;
  /**
   * A blank: the row's value is a rule across the value column - a signature line, a name line - drawn by `ReportSection` at
   * the column's own width. It is never a run of characters: a string of underscores is as long as its character count, not as
   * long as the column, so it stops short of the column's end in one language and overruns it in the other, and the two
   * languages then draw two different form fields.
   */
  rule?: boolean;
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
  /** 062 FR-020: one row per tooth with a condition, existing or planned work (header cells in reading order). */
  teethTable?: { title: string; columns: string[]; rows: string[][] };
}

/**
 * 062 FR-020/FR-003: the chart report's source, built once for the page and the export harness. Counts are numbers of the document (Arabic-Indic in Arabic), tooth codes stay as the
 * notation writes them; the per-tooth table lists each tooth that has an open condition, existing work or planned work.
 */
export const chartReportSourceOf = (patient: ReportPatientHeader, teeth: Tooth[], labelMode: LabelMode, t: ReportTranslate, rtl: boolean): ChartReportSource => {
  const summary = summarizeChart(teeth);
  // Audit 2026-10-25 CLN-02/CLN-06: Palmer prints as FDI (no bracket glyphs in the report font) and the report says which.
  const mode = printLabelMode(labelMode);
  const plannedOf = (tooth: Tooth) => [...new Set((tooth.planned ?? []).map((item) => (item.dental_kind ? t(`dental.procedure_kind.${item.dental_kind}`) : item.name)))].join(', ');
  const rows = teeth
    .map((tooth) => ({
      tooth,
      conditions: [...new Set(tooth.conditions.filter((c) => c.status !== 'treated').map((c) => t(`dental.condition_type.${c.condition}`)))].join(', '),
      existing: workOf(tooth).kinds.map((kind) => t(`dental.procedure_kind.${kind}`)).join(', '),
      planned: plannedOf(tooth),
    }))
    .filter((r) => r.conditions || r.existing || r.planned)
    .map((r) => [toothLabelOf(r.tooth.tooth_number, mode), r.conditions || '—', r.existing || '—', r.planned || '—']);
  return {
    patient,
    notation: t('reports.tooth_notation', { notation: t(`dental.label_mode.${mode}`) }),
    conditions: summary.by_type.map(({ condition, teeth: count }) => ({ label: t(`dental.condition_type.${condition}`), value: localDigits(`${count}`, rtl) })),
    existingWork: summary.by_kind.map(({ kind, teeth: count }) => ({ label: t(`dental.procedure_kind.${kind}`), value: localDigits(`${count}`, rtl) })),
    plannedWork: teeth
      .filter((tooth) => (tooth.planned?.length ?? 0) > 0)
      .map((tooth) => ({ label: toothLabelOf(tooth.tooth_number, mode), value: plannedOf(tooth) })),
    findings: [],
    teethTable: rows.length > 0 ? { title: t('reports.chart.teeth'), columns: [t('reports.chart.col_tooth'), t('reports.chart.col_condition'), t('reports.chart.existing_work'), t('reports.chart.planned_work')], rows } : undefined,
  };
};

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
  /** 062 FR-021: the exam date under the patient line. */
  metaLines?: string[];
  /** 062 FR-021: the readings as a table (probing depth and attachment loss per tooth, in mm); the plain `readings` lines print when there is none. */
  readingsTable?: { title: string; columns: string[]; rows: string[][] };
}

/** One tooth of an exam as the readings table needs it. */
export interface PerioReadingTooth {
  tooth_number: number;
  skipped?: boolean;
  sites?: Partial<Record<string, { probing_depth?: number | null; attachment_level?: number | null }>> | null;
}

const BUCCAL_SITES = ['mb', 'b', 'db'] as const;
const LINGUAL_SITES = ['ml', 'l', 'dl'] as const;

/**
 * 062 FR-021/FR-003: the perio readings as a table - per measured tooth the probing depths and the attachment levels of the three buccal then the three lingual sites ("3 2 3 / 3 2 3"),
 * in millimetres (the headers say so), in the print notation, a site without a value as a dash. Teeth without a saved site and skipped teeth are not listed.
 */
export const perioReadingsTable = (teeth: PerioReadingTooth[], mode: LabelMode, t: ReportTranslate, rtl: boolean): { title: string; columns: string[]; rows: string[][] } | undefined => {
  const face = (tooth: PerioReadingTooth, keys: readonly string[], field: 'probing_depth' | 'attachment_level') =>
    keys.map((key) => { const value = tooth.sites?.[key]?.[field]; return value == null ? '–' : localDigits(`${value}`, rtl); }).join(' ');
  const both = (tooth: PerioReadingTooth, field: 'probing_depth' | 'attachment_level') => `${face(tooth, BUCCAL_SITES, field)} / ${face(tooth, LINGUAL_SITES, field)}`;
  const rows = teeth
    .filter((tooth) => !tooth.skipped && Object.keys(tooth.sites ?? {}).length > 0)
    .map((tooth) => [toothLabelOf(tooth.tooth_number, printLabelMode(mode)), both(tooth, 'probing_depth'), both(tooth, 'attachment_level')]);
  return rows.length > 0 ? { title: t('reports.perio.readings'), columns: [t('reports.perio.col_tooth'), t('reports.perio.col_probing'), t('reports.perio.col_attachment')], rows } : undefined;
};

/** 062 FR-021/FR-003: the perio summary's lines with their units (mm) and, in Arabic, the document's digits. */
export const perioSummaryLines = (summary: PerioSummaryFigures, t: ReportTranslate, rtl: boolean): ReportLine[] => {
  const mm = (value: number) => t('reports.document.unit_mm', { value: localDigits(`${value}`, rtl) });
  const lines: ReportLine[] = [];
  if (summary.bop_pct !== null) lines.push({ label: t('perio.summary.bop'), value: localDigits(`${summary.bop_pct}%`, rtl) });
  if (summary.mean_pd !== null) lines.push({ label: t('perio.summary.mean_pd'), value: mm(summary.mean_pd) });
  if (summary.mean_cal !== null) lines.push({ label: t('perio.summary.mean_cal'), value: mm(summary.mean_cal) });
  lines.push({ label: t('perio.summary.sites_ge4'), value: localDigits(`${summary.sites_ge4}`, rtl) });
  lines.push({ label: t('perio.summary.sites_ge6'), value: localDigits(`${summary.sites_ge6}`, rtl) });
  return lines;
};

/** The perio report's readings: one line per tooth in the print notation (`printLabelMode`) with its number of sites —
 * audit 2026-10-25 CLN-02: it printed the stored Universal number as "#18". */
export const perioReadingLines = (teeth: { tooth_number: number; sites?: Record<string, unknown> | null }[], mode: LabelMode, rtl = false): ReportLine[] =>
  teeth.map((tooth) => ({ label: toothLabelOf(tooth.tooth_number, printLabelMode(mode)), value: localDigits(`${Object.keys(tooth.sites ?? {}).length}`, rtl) }));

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
export const recallLines = (assessment: PerioAssessment | null, t: (key: string) => string, language = 'en'): ReportLine[] => {
  if (!assessment) return [];
  const lines: ReportLine[] = [];
  const rtl = language === 'ar';
  if (assessment.recall_interval_months) {
    lines.push({ label: t('perio.recall.choose'), value: localDigits(t(`perio.recall.months_${assessment.recall_interval_months}`), rtl) });
  }
  // 062 FR-004: a long date, never the stored ISO text
  lines.push({ label: t('perio.recall.next_date'), value: assessment.next_recall_date ? formatLongAny(assessment.next_recall_date, language) : t('perio.recall.none') });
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
export const targetLines = (summary: PerioSummaryFigures | null, t: (key: string) => string, rtl = false): ReportLine[] => {
  if (!summary) return [];
  return STABILITY_TARGETS.map(({ key, met }) => ({
    // the target's wording carries its own figures ("Plaque < 20%"): in Arabic they are the document's digits (a label with a Latin letter stays whole)
    label: localDigits(t(`reports.stability.target_${key}`), rtl),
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
  /** 062 FR-022: the visit date and the doctor under the patient line. */
  metaLines?: string[];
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
  /** 062 FR-023: the exam date under the patient line. */
  metaLines?: string[];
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
  /** The clinic's own details, printed one line each at the foot of the document; a blank field prints nothing. */
  address?: string | null;
  phone?: string | null;
  payment_instructions?: string | null;
  /** #466: the Arabic variant of each. The document prints its own language, falling back to the one that is filled. */
  address_ar?: string | null;
  payment_instructions_ar?: string | null;
  logo?: string | null;
  /**
   * #535: the opacity the logo is drawn at as the document's watermark, derived from the logo's own ink when the caller measured it
   * (`reports/watermark.ts`). Absent or null keeps the fallback, so a document built without a measurement still prints a mark.
   */
  logo_opacity?: number | null;
}

/** The letterhead of an organisation; `null` when there is not even a name to print. */
export const buildOrganizationHeader = (
  org: {
    name?: string | null;
    name_ar?: string | null;
    tax_id?: string | null;
    address?: string | null;
    phone?: string | null;
    payment_instructions?: string | null;
    address_ar?: string | null;
    payment_instructions_ar?: string | null;
  } | null | undefined,
  logo: string | null | undefined,
  taxLabel: string,
  logoOpacity?: number | null
): ReportOrganizationHeader | null =>
  org?.name
    ? {
        name: org.name,
        name_ar: org.name_ar ?? null,
        tax_id: org.tax_id || null,
        tax_id_label: taxLabel,
        address: org.address || null,
        phone: org.phone || null,
        payment_instructions: org.payment_instructions || null,
        address_ar: org.address_ar || null,
        payment_instructions_ar: org.payment_instructions_ar || null,
        logo: logo || null,
        // #535: the opacity is carried only when a caller measured it, so a header built without a measurement keeps the shape it
        // always had and `ReportDocument` falls back to the standard opacity rather than reading a null.
        ...(logoOpacity === undefined || logoOpacity === null ? {} : { logo_opacity: logoOpacity }),
      }
    : null;

// ---- Sources shared by the pages and the export harness (062 tranche 4) -----------------------------------------

/** pages/PerioExam: the perio exam report's source - the exam date, readings, summary with units, confirmed staging, the recall as a long date. */
export const perioReportSourceOf = (
  exam: { exam_date: string; teeth: PerioReadingTooth[]; summary: PerioSummaryFigures | null },
  patient: ReportPatientHeader,
  assessment: PerioAssessment | null,
  labelMode: LabelMode,
  t: ReportTranslate,
  language: string
): PerioReportSource => ({
  patient,
  // Audit 2026-10-25 CLN-02/CLN-06: readings in the reader's notation (Palmer prints as FDI), and the report says which.
  notation: t('reports.tooth_notation', { notation: t(`dental.label_mode.${printLabelMode(labelMode)}`) }),
  metaLines: documentDateLine('exam_date', exam.exam_date, language, t),
  readings: perioReadingLines(exam.teeth, labelMode, language === 'ar'),
  readingsTable: perioReadingsTable(exam.teeth, labelMode, t, language === 'ar'),
  summary: exam.summary ? perioSummaryLines(exam.summary, t, language === 'ar') : [],
  staging: stagingLines(assessment, t),
  recall: recallLines(assessment, t, language),
});

/** pages/PerioExam: the stability report's source - the exam date, confirmed staging, the targets. */
export const stabilityReportSourceOf = (
  exam: { exam_date: string; summary: PerioSummaryFigures | null },
  patient: ReportPatientHeader,
  assessment: PerioAssessment | null,
  t: ReportTranslate,
  language: string
): StabilityReportSource => ({
  patient,
  metaLines: documentDateLine('exam_date', exam.exam_date, language, t),
  staging: stagingLines(assessment, t),
  targets: targetLines(exam.summary, t, language === 'ar'),
});

/** What pages/Encounter hands over for the visit summary: the data as the page holds it, the lines that need the page's own helpers already built. */
export interface VisitReportInput {
  patient: ReportPatientHeader;
  complaint?: string | null;
  intake: ReportLine[];
  diagnoses: { name: string; name_ar?: string | null; kind: string; tooth_numbers: number[] }[];
  /** The label is built by the page (name and teeth); the price is the stored decimal string. */
  procedures: { label: string; total_price: string }[];
  plan: ReportLine[];
  followUp: { needed: boolean; date?: string | null };
  prescriptions: ReportLine[];
  encounterDate: string;
  provider: Parameters<typeof doctorLine>[0];
}

/** pages/Encounter: the visit summary's source (062 FR-022): `name_ar` diagnoses in Arabic, prices in the clinic's currency, the visit date and the doctor, a long follow-up date. */
export const visitReportSourceOf = (input: VisitReportInput, labelMode: LabelMode, currency: string, t: ReportTranslate, language: string): VisitReportSource => {
  const mode = printLabelMode(labelMode);
  return {
    patient: input.patient,
    complaint: input.complaint ?? undefined,
    // 062 FR-003: the intake line's numbers are the document's digits in Arabic (a line with a Latin unit stays whole: units are Latin)
    intake: input.intake.map((line) => ({ ...line, value: localDigits(line.value, language === 'ar') })),
    // Audit CLN-06 / C4-08: a record that leaves the app says which tooth - in the print notation (Palmer prints as FDI), named under the patient line.
    notation: t('reports.tooth_notation', { notation: t(`dental.label_mode.${mode}`) }),
    metaLines: [...documentDateLine('visit_date', input.encounterDate, language, t), ...doctorLine(input.provider, language, t)],
    findings: input.diagnoses.map((d) => {
      const name = language === 'ar' && d.name_ar ? d.name_ar : d.name;
      return { label: d.tooth_numbers.length > 0 ? `${name} (${d.tooth_numbers.map((n) => toothLabelOf(n, mode)).join(', ')})` : name, value: t(`encounter.findings.kind.${d.kind}`) };
    }),
    procedures: input.procedures.map((p) => ({ label: p.label, value: formatMoney(p.total_price, currency, language) })),
    plan: input.plan,
    followUp: input.followUp.needed ? [{ label: t('reports.visit.follow_up'), value: input.followUp.date ? formatLongAny(input.followUp.date, language) : t('encounter.summary.none') }] : [],
    // 053 (MVP v1.51 §9 rule 21): the visit summary lists its issued prescriptions.
    prescriptions: input.prescriptions,
  };
};
