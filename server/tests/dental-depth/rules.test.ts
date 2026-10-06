import fs from 'fs';
import path from 'path';
import { $Enums } from '@prisma/client';
import {
  CONDITION_DETAILS, COVERED_TEETH_KINDS, DENTAL_MATERIALS, DETAILS_BY_CONDITION, ICDAS_CODES, IMPLANT_ONLY_KINDS, IMPLANT_RETAINED_KINDS, KINDS_ON_IMPLANT,
  KINDS_ON_MISSING, KINDS_ON_RETAINED_ROOT, LESION_TYPES, MATERIALS_BY_KIND, MISSING_DETAILS, ORTHO_APPLIANCES, ORTHO_DRIFTS, ORTHO_VERTICALS,
  RADIOGRAPHIC_DEPTHS, REMOVABLE_KINDS, WARNED_ON_MISSING, conditionFailures, conditionWarnings, depthStep, detailsFor, kindOfferedOn, materialsFor,
  normaliseCoveredTeeth, normaliseSurfaceDetails, pruneSurfaceDetails, rowToothOf, toothFailures, toothWarnings, workFailures, workWarnings,
  type ConditionDetailInput, type RuleFailure, type SurfaceDetail, type ToothState, type WorkInput,
} from '../../src/shared/dental-rules';

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/dental-rules-reference.json'), 'utf8')) as {
  details_by_condition: Record<string, string[]>;
  lesion_types: string[];
  icdas_codes: number[];
  radiographic_depths: string[];
  materials: string[];
  materials_by_kind: Record<string, string[]>;
  kinds_on_implant: string[];
  kinds_on_missing: string[];
  warned_on_missing: string[];
  kinds_on_retained_root: string[];
  implant_only_kinds: string[];
  removable_kinds: string[];
  covered_teeth_kinds: string[];
  implant_retained_kinds: string[];
  condition_cases: { name: string; tooth: { tooth_number: number; status: string }; input: ConditionDetailInput; failures: RuleFailure[] }[];
  normalise_cases: { input: unknown; output: unknown }[];
  prune_cases: { input: unknown; surfaces: string[]; output: unknown }[];
  depth_steps: { entry: SurfaceDetail | null; step: number }[];
  work_cases: { name: string; tooth: ToothState; input: WorkInput; covered?: ToothState[]; failures: RuleFailure[] }[];
  offered_cases: { kind: string; tooth: ToothState; offered: boolean }[];
  row_tooth_cases: { kind: string; tooth_number: number; covered_teeth: number[]; row: number }[];
  covered_normalise_cases: { input: number[]; output: number[] }[];
  tooth_cases: { input: { status: string; mobility?: number; missing_detail?: string }; failures: RuleFailure[]; warnings: string[] }[];
  condition_warning_cases: { condition: string; tooth: { status: string; work_kinds?: string[] }; warnings: string[] }[];
  work_warning_cases: { kind: string; tooth: { status: string }; covered_statuses: string[]; warnings: string[] }[];
};

/** 021 research R13: the chart rule tables (MVP v1.16 §10 rules 14–19, data-model A.1–A.3) against the shared fixture. */
describe('shared/dental-rules', () => {
  it('uses exactly the database vocabularies of migration chart_depth', () => {
    expect([...CONDITION_DETAILS]).toEqual(Object.values($Enums.ToothConditionDetail));
    expect([...LESION_TYPES]).toEqual(Object.values($Enums.PeriapicalLesionType));
    expect([...DENTAL_MATERIALS]).toEqual(Object.values($Enums.DentalMaterial));
    expect([...MISSING_DETAILS]).toEqual(Object.values($Enums.MissingToothDetail));
    expect([...ORTHO_APPLIANCES]).toEqual(Object.values($Enums.OrthoAppliance));
    expect([...ORTHO_DRIFTS]).toEqual(Object.values($Enums.OrthoDrift));
    expect([...ORTHO_VERTICALS]).toEqual(Object.values($Enums.OrthoVertical));
    const types = new Set<string>(Object.values($Enums.ToothConditionType));
    for (const type of Object.keys(DETAILS_BY_CONDITION)) expect(types.has(type)).toBe(true);
    const kinds = new Set<string>(Object.values($Enums.DentalProcedureKind));
    for (const kind of [...Object.keys(MATERIALS_BY_KIND), ...KINDS_ON_IMPLANT, ...KINDS_ON_MISSING, ...COVERED_TEETH_KINDS]) expect(kinds.has(kind)).toBe(true);
  });

  it('holds tables A.1–A.3 of the data model', () => {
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
    // Every detail value belongs to exactly one condition type's list.
    expect(Object.values(DETAILS_BY_CONDITION).flat().sort()).toEqual([...CONDITION_DETAILS].sort());
  });

  it('is mirrored line by line in the client, which reads the same fixture', () => {
    const client = path.join(__dirname, '../../../client/src');
    const body = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
    expect(body(path.join(client, 'components/dental/rules.ts'))).toBe(body(path.join(__dirname, '../../src/shared/dental-rules.ts')));
    expect(JSON.parse(fs.readFileSync(path.join(client, 'test/fixtures/dental-rules-reference.json'), 'utf8'))).toEqual(fixture);
  });

  it('offers no detail and no material where the tables list none', () => {
    expect(detailsFor('caries')).toEqual([]);
    expect(detailsFor('constructor')).toEqual([]);
    expect(materialsFor('root_canal')).toEqual([]);
    expect(materialsFor('toString')).toEqual([]);
  });

  it.each(fixture.condition_cases.map((c) => [c.name, c] as const))('condition: %s', (_name, c) => {
    expect(conditionFailures(c.input, c.tooth)).toEqual(c.failures);
  });

  it('normalises and prunes surface details', () => {
    for (const c of fixture.normalise_cases) expect(normaliseSurfaceDetails(c.input)).toEqual(c.output);
    for (const c of fixture.prune_cases) expect(pruneSurfaceDetails(c.input, c.surfaces)).toEqual(c.output);
  });

  it('steps the caries fill by ICDAS and radiographic depth', () => {
    for (const c of fixture.depth_steps) expect({ entry: c.entry, step: depthStep(c.entry) }).toEqual(c);
  });

  it.each(fixture.work_cases.map((c) => [c.name, c] as const))('work: %s', (_name, c) => {
    expect(workFailures(c.input, c.tooth, c.covered)).toEqual(c.failures);
  });

  it('offers spanning kinds by the span rule and the others by table A.3', () => {
    for (const c of fixture.offered_cases) expect({ ...c, offered: kindOfferedOn(c.kind, c.tooth) }).toEqual(c);
  });

  it('places spanning work on the lowest covered tooth and stores covered teeth once, ascending', () => {
    for (const c of fixture.row_tooth_cases) expect(rowToothOf(c.kind, c.tooth_number, c.covered_teeth)).toBe(c.row);
    for (const c of fixture.covered_normalise_cases) expect(normaliseCoveredTeeth(c.input)).toEqual(c.output);
  });

  it('checks the tooth-record fields and warns on mobility 3 of an implant', () => {
    for (const c of fixture.tooth_cases) {
      expect(toothFailures(c.input)).toEqual(c.failures);
      expect(toothWarnings(c.input)).toEqual(c.warnings);
    }
  });

  it('returns the contradiction warnings of rule 19', () => {
    for (const c of fixture.condition_warning_cases) expect(conditionWarnings(c.condition, c.tooth)).toEqual(c.warnings);
    for (const c of fixture.work_warning_cases) expect(workWarnings(c.kind, c.tooth, c.covered_statuses)).toEqual(c.warnings);
  });
});
