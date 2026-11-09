import { describe, expect, it } from 'vitest';
import {
  buildChartReportSections,
  buildPerioReportSections,
  buildVisitReportSections,
  buildStabilityReportSections,
  stagingLines,
  recallLines,
  targetLines,
  documentDateLine,
  doctorLine,
  perioSummaryLines,
  type ChartReportSource,
  type PerioReportSource,
  type VisitReportSource,
  type StabilityReportSource,
} from '../../reports/builders';
import type { PerioAssessment, PerioSummaryFigures } from '../../api/perio';

const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' };
const line = { label: 'x', value: 'y' };
const t = (key: string) => key;

const assessment = (overrides: Partial<PerioAssessment> = {}): PerioAssessment => ({
  status: 'confirmed',
  suggested: { diagnosis: null, stage: null, extent: null, grade: null, recall_interval_months: 6, reasons: [], missing: [] },
  diagnosis: 'periodontitis',
  stage: 'stage_2',
  extent: 'generalized',
  grade: 'grade_b',
  override_reasons: null,
  smoking: null,
  diabetes: null,
  hba1c: null,
  hba1c_date: null,
  teeth_lost_perio: null,
  bone_loss_pct: null,
  recall_interval_months: 6,
  next_recall_date: '2027-01-01',
  confirmed_at: '2026-10-01T00:00:00.000Z',
  confirmed_by: 'u1',
  ...overrides,
});

const summary = (overrides: Partial<PerioSummaryFigures> = {}): PerioSummaryFigures => ({
  bop_pct: 10, mean_pd: 2, mean_cal: 1, sites_ge4: 2, sites_ge6: 0, mobile_teeth: 0, furcation_teeth: 0,
  measured_teeth: 32, measured_sites: 192, plaque_pct: 5, mean_pi: null, mean_gi: null, mean_mpi: null,
  mean_mbi: null, recession_sites: null,
  ...overrides,
});

describe('report builders (021 US13, FR-085) — only permitted sections are included', () => {
  it('chart report drops plans without treatment_plans:read and findings without record_findings', () => {
    const source: ChartReportSource = {
      patient,
      conditions: [line],
      existingWork: [line],
      plannedWork: [line],
      findings: [line],
    };
    const can = (resource: string, action: string) => resource === 'dental_chart' && action === 'read';
    const sections = buildChartReportSections(source, can);
    expect(sections.conditions).toEqual([line]);
    expect(sections.existingWork).toEqual([line]);
    expect(sections.plannedWork).toBeUndefined();
    expect(sections.findings).toBeUndefined();
  });

  it('chart report includes every section when every grant is held', () => {
    const source: ChartReportSource = { patient, conditions: [line], existingWork: [line], plannedWork: [line], findings: [line] };
    const sections = buildChartReportSections(source, () => true);
    expect(sections).toEqual({ conditions: [line], existingWork: [line], plannedWork: [line], findings: [line] });
  });

  it('perio report includes staging and recall with perio_chart:read (assessment grant, not analyze)', () => {
    const source: PerioReportSource = { patient, readings: [line], summary: [line], staging: [line], recall: [line] };
    const can = (resource: string, action: string) => resource === 'perio_chart' && action === 'read';
    const sections = buildPerioReportSections(source, can);
    expect(sections.readings).toEqual([line]);
    expect(sections.summary).toEqual([line]);
    expect(sections.staging).toEqual([line]);
    expect(sections.recall).toEqual([line]);
  });

  it('perio report drops every section without perio_chart:read', () => {
    const source: PerioReportSource = { patient, readings: [line], summary: [line], staging: [line], recall: [line] };
    const sections = buildPerioReportSections(source, () => false);
    expect(sections).toEqual({});
  });

  it('perio report includes comparison only when supplied and permitted', () => {
    const source: PerioReportSource = { patient, readings: [], summary: [], staging: [], recall: [], comparison: [line] };
    const sections = buildPerioReportSections(source, () => true);
    expect(sections.comparison).toEqual([line]);
  });

  it('visit report drops the plan section without treatment_plans:read', () => {
    const source: VisitReportSource = { patient, intake: [line], findings: [line], procedures: [line], plan: [line], followUp: [line] };
    const can = (resource: string) => resource !== 'treatment_plans';
    const sections = buildVisitReportSections(source, can);
    expect(sections.plan).toBeUndefined();
    expect(sections.intake).toEqual([line]);
  });

  it('stability report needs perio_chart:read for both sections', () => {
    const source: StabilityReportSource = { patient, targets: [line], staging: [line] };
    expect(buildStabilityReportSections(source, () => false)).toEqual({});
    const can = (resource: string, action: string) => resource === 'perio_chart' && action === 'read';
    expect(buildStabilityReportSections(source, can)).toEqual({ targets: [line], staging: [line] });
  });

  describe('stagingLines (021 US13 T127 fix) — only a confirmed assessment prints', () => {
    it('is empty with no assessment', () => {
      expect(stagingLines(null, t)).toEqual([]);
    });

    it('is empty while the assessment is still suggested', () => {
      expect(stagingLines(assessment({ status: 'suggested' }), t)).toEqual([]);
    });

    it('lists diagnosis/stage/extent/grade once confirmed', () => {
      expect(stagingLines(assessment(), t)).toEqual([
        { label: 'perio.assessment.diagnosis', value: 'perio.assessment.diagnosis_periodontitis' },
        { label: 'perio.assessment.stage', value: 'perio.assessment.stage_stage_2' },
        { label: 'perio.assessment.extent', value: 'perio.assessment.extent_generalized' },
        { label: 'perio.assessment.grade', value: 'perio.assessment.grade_grade_b' },
      ]);
    });
  });

  describe('recallLines (021 US13 T127 fix)', () => {
    it('is empty with no assessment', () => {
      expect(recallLines(null, t)).toEqual([]);
    });

    it('includes the chosen interval and the next recall date when set', () => {
      expect(recallLines(assessment(), t)).toEqual([
        { label: 'perio.recall.choose', value: 'perio.recall.months_6' },
        // 062 FR-004: a long date, not the stored ISO text
        { label: 'perio.recall.next_date', value: '1 January 2027' },
      ]);
    });

    it('writes the date in the reader\'s language and digits', () => {
      const [, next] = recallLines(assessment(), t, 'ar');
      expect(next.value).toMatch(/^[٠-٩]+ .+ ٢٠٢٧/);
    });

    it('falls back to the "no date" line without a recall date or interval', () => {
      expect(recallLines(assessment({ recall_interval_months: null, next_recall_date: null }), t)).toEqual([
        { label: 'perio.recall.next_date', value: 'perio.recall.none' },
      ]);
    });
  });

  describe('document lines (062 FR-020 to FR-023)', () => {
    const tt = (key: string, options?: Record<string, unknown>) => `${key}|${JSON.stringify(options ?? {})}`;

    it('documentDateLine is a long date, and empty without a day', () => {
      expect(documentDateLine('exam_date', '2026-11-05', 'en', tt)).toEqual(['reports.document.exam_date|{"date":"5 November 2026"}']);
      expect(documentDateLine('visit_date', null, 'en', tt)).toEqual([]);
    });

    it('doctorLine names the doctor in the reader\'s language', () => {
      const doctor = { first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: '' };
      expect(doctorLine(doctor, 'en', tt)).toEqual(['reports.document.doctor|{"name":"Dina Doctor"}']);
      expect(doctorLine(doctor, 'ar', tt)).toEqual(['reports.document.doctor|{"name":"دينا"}']);
      expect(doctorLine(null, 'en', tt)).toEqual([]);
    });

    it('perioSummaryLines carry mm and, in Arabic, the document\'s digits', () => {
      const lines = perioSummaryLines({ ...summary(), bop_pct: 24, mean_pd: 3.2, mean_cal: null, sites_ge4: 31, sites_ge6: 4 }, tt, true);
      expect(lines).toEqual([
        { label: 'perio.summary.bop|{}', value: '٢٤%' },
        { label: 'perio.summary.mean_pd|{}', value: 'reports.document.unit_mm|{"value":"٣٫٢"}' },
        { label: 'perio.summary.sites_ge4|{}', value: '٣١' },
        { label: 'perio.summary.sites_ge6|{}', value: '٤' },
      ]);
      expect(perioSummaryLines({ ...summary(), bop_pct: 24, mean_pd: 3.2 }, tt, false)[0].value).toBe('24%');
    });
  });

  describe('targetLines (021 US13 T127 fix, FR-077)', () => {
    it('is empty with no summary', () => {
      expect(targetLines(null, t)).toEqual([]);
    });

    it('marks every target met when the figures are within the fixed thresholds', () => {
      expect(targetLines(summary(), t)).toEqual([
        { label: 'reports.stability.target_plaque', value: 'reports.stability.met' },
        { label: 'reports.stability.target_bleeding', value: 'reports.stability.met' },
        { label: 'reports.stability.target_deep_sites', value: 'reports.stability.met' },
        { label: 'reports.stability.target_furcation', value: 'reports.stability.met' },
      ]);
    });

    it('marks a target not met when the figures exceed the threshold', () => {
      const lines = targetLines(summary({ plaque_pct: 25, bop_pct: 30, sites_ge6: 2, furcation_teeth: 1 }), t);
      expect(lines.every((line) => line.value === 'reports.stability.not_met')).toBe(true);
    });
  });
});
