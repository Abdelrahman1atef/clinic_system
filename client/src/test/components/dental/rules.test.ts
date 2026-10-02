import { describe, it, expect } from 'vitest';
import fixture from '../../fixtures/dental-rules-reference.json';
import {
  CONDITION_DETAILS, COVERED_TEETH_KINDS, DENTAL_MATERIALS, DETAILS_BY_CONDITION, ICDAS_CODES, IMPLANT_ONLY_KINDS, IMPLANT_RETAINED_KINDS, KINDS_ON_IMPLANT,
  KINDS_ON_MISSING, KINDS_ON_RETAINED_ROOT, LESION_TYPES, MATERIALS_BY_KIND, RADIOGRAPHIC_DEPTHS, REMOVABLE_KINDS, WARNED_ON_MISSING, conditionFailures,
  conditionWarnings, depthStep, kindOfferedOn, normaliseCoveredTeeth, normaliseSurfaceDetails, pruneSurfaceDetails, rowToothOf, toothFailures,
  toothWarnings, workFailures, workWarnings,
  type ConditionDetailInput, type SurfaceDetail, type ToothState, type WorkInput,
} from '../../../components/dental/rules';

/** 021 research R13: the client mirror gives the same answers as `server/src/shared/dental-rules.ts` on the shared fixture. */
describe('dental rules mirror (parity with the server fixture)', () => {
  it('holds the same tables A.1–A.3', () => {
    expect(DETAILS_BY_CONDITION).toEqual(fixture.details_by_condition);
    expect([...LESION_TYPES]).toEqual(fixture.lesion_types);
    expect([...ICDAS_CODES]).toEqual(fixture.icdas_codes);
    expect([...RADIOGRAPHIC_DEPTHS]).toEqual(fixture.radiographic_depths);
    expect([...DENTAL_MATERIALS]).toEqual(fixture.materials);
    expect(MATERIALS_BY_KIND).toEqual(fixture.materials_by_kind);
    expect([...KINDS_ON_IMPLANT]).toEqual(fixture.kinds_on_implant);
    expect([...KINDS_ON_MISSING]).toEqual(fixture.kinds_on_missing);
    expect([...WARNED_ON_MISSING]).toEqual(fixture.warned_on_missing);
    expect([...KINDS_ON_RETAINED_ROOT]).toEqual(fixture.kinds_on_retained_root);
    expect([...IMPLANT_ONLY_KINDS]).toEqual(fixture.implant_only_kinds);
    expect([...REMOVABLE_KINDS]).toEqual(fixture.removable_kinds);
    expect([...COVERED_TEETH_KINDS]).toEqual(fixture.covered_teeth_kinds);
    expect([...IMPLANT_RETAINED_KINDS]).toEqual(fixture.implant_retained_kinds);
    expect(Object.values(DETAILS_BY_CONDITION).flat().sort()).toEqual([...CONDITION_DETAILS].sort());
  });

  it.each(fixture.condition_cases.map((c) => [c.name, c] as const))('condition: %s', (_name, c) => {
    expect(conditionFailures(c.input as ConditionDetailInput, c.tooth)).toEqual(c.failures);
  });

  it('normalises and prunes surface details the same way', () => {
    for (const c of fixture.normalise_cases) expect(normaliseSurfaceDetails(c.input)).toEqual(c.output);
    for (const c of fixture.prune_cases) expect(pruneSurfaceDetails(c.input, c.surfaces)).toEqual(c.output);
  });

  it('steps the caries fill the same way', () => {
    for (const c of fixture.depth_steps) expect(depthStep(c.entry as SurfaceDetail | null)).toBe(c.step);
  });

  it.each(fixture.work_cases.map((c) => [c.name, c] as const))('work: %s', (_name, c) => {
    expect(workFailures(c.input as WorkInput, c.tooth, (c as { covered?: ToothState[] }).covered)).toEqual(c.failures);
  });

  it('offers the same kinds per tooth state', () => {
    for (const c of fixture.offered_cases) expect({ ...c, offered: kindOfferedOn(c.kind, c.tooth) }).toEqual(c);
  });

  it('agrees on the row tooth, the tooth-record fields and the warnings', () => {
    for (const c of fixture.row_tooth_cases) expect(rowToothOf(c.kind, c.tooth_number, c.covered_teeth)).toBe(c.row);
    for (const c of fixture.covered_normalise_cases) expect(normaliseCoveredTeeth(c.input)).toEqual(c.output);
    for (const c of fixture.tooth_cases) {
      expect(toothFailures(c.input)).toEqual(c.failures);
      expect(toothWarnings(c.input)).toEqual(c.warnings);
    }
    for (const c of fixture.condition_warning_cases) expect(conditionWarnings(c.condition, c.tooth)).toEqual(c.warnings);
    for (const c of fixture.work_warning_cases) expect(workWarnings(c.kind, c.tooth, c.covered_statuses)).toEqual(c.warnings);
  });
});
