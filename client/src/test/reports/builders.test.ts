import { describe, expect, it } from 'vitest';
import {
  buildChartReportSections,
  buildPerioReportSections,
  buildVisitReportSections,
  buildStabilityReportSections,
  type ChartReportSource,
  type PerioReportSource,
  type VisitReportSource,
  type StabilityReportSource,
} from '../../reports/builders';

const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' };
const line = { label: 'x', value: 'y' };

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

  it('perio report drops staging without perio_chart:analyze', () => {
    const source: PerioReportSource = { patient, readings: [line], summary: [line], staging: [line], recall: [line] };
    const can = (resource: string, action: string) => resource === 'perio_chart' && action === 'read';
    const sections = buildPerioReportSections(source, can);
    expect(sections.readings).toEqual([line]);
    expect(sections.summary).toEqual([line]);
    expect(sections.staging).toBeUndefined();
    expect(sections.recall).toEqual([line]);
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

  it('stability report needs perio_chart:analyze for both sections', () => {
    const source: StabilityReportSource = { patient, targets: [line], staging: [line] };
    expect(buildStabilityReportSections(source, () => false)).toEqual({});
    expect(buildStabilityReportSections(source, () => true)).toEqual({ targets: [line], staging: [line] });
  });
});
