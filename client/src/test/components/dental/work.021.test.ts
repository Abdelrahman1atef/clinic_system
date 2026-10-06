import { describe, it, expect } from 'vitest';
import i18n from '../../../i18n';
import { DENTAL_PROCEDURE_KINDS, DRAWN_KINDS, coveringWorkOf, plannedWorkOf, spanConnectors, workLegendOf, workOf } from '../../../components/dental/work';
import { summarizeChart } from '../../../components/dental/summary';
import { statusText, toothTooltip, workLabel } from '../../../components/dental/chartText';
import { detailMarksOf, failedRestorationsOf } from '../../../components/dental/geometry';
import type { DentalProcedureKind, ToothWorkItem } from '../../../api/dental';
import { adultTeeth, conditionFor, toothFor } from './fixtures';

const t = i18n.t.bind(i18n);
const item = (kind: DentalProcedureKind, extra: Partial<ToothWorkItem> = {}, id = `w-${kind}`): ToothWorkItem => ({ id, kind, surfaces: [], ...extra });

/** 021 US6 (FR-038–FR-044, MVP v1.16 §10 *drawing additions*): the new kinds, materials, spanning work and missing detail. */
describe('workOf — the v1.16 kinds', () => {
  it('knows all 24 kinds; only extraction, scaling and other keep the generic marker', () => {
    expect(DENTAL_PROCEDURE_KINDS).toHaveLength(24);
    expect(new Set(DENTAL_PROCEDURE_KINDS).size).toBe(24);
    expect(DENTAL_PROCEDURE_KINDS[DENTAL_PROCEDURE_KINDS.length - 1]).toBe('other');
    expect(DENTAL_PROCEDURE_KINDS.filter((k) => !DRAWN_KINDS.includes(k))).toEqual(['extraction', 'scaling', 'other']);
  });

  it('draws a crown preparation as a stump until a crown is recorded', () => {
    expect(workOf(toothFor(3, { procedures: [item('crown_preparation')] }))).toMatchObject({ prep: true, generic: false, kinds: ['crown_preparation'] });
    expect(workOf(toothFor(3, { procedures: [item('crown_preparation'), item('crown')] })).prep).toBe(false);
  });

  it('shows a dressing as a root canal in progress until a root filling replaces it (FR-044, scenario 3)', () => {
    const dressing = workOf(toothFor(9, { procedures: [item('endo_dressing')] }));
    expect(dressing).toMatchObject({ endo: 'dressing', pulp: false, canal: false, kinds: ['endo_dressing'] });
    expect(workLabel('endo_dressing', undefined, t)).toBe('Root canal in progress');

    const filled = workOf(toothFor(9, { procedures: [item('endo_dressing'), item('root_canal')] }));
    expect(filled).toMatchObject({ endo: 'complete', pulp: true, canal: true, kinds: ['root_canal'] });
    const incomplete = workOf(toothFor(9, { procedures: [item('endo_dressing'), item('root_filling_incomplete')] }));
    expect(incomplete).toMatchObject({ endo: 'incomplete', canal: false, kinds: ['root_filling_incomplete'] });
    // A later dressing (retreatment) puts the canal back in progress.
    expect(workOf(toothFor(9, { procedures: [item('root_canal'), item('endo_dressing')] })).endo).toBe('dressing');
  });

  it('cuts the root tip for an apicoectomy — drawn by Advanced only, so Basic keeps its marker', () => {
    expect(workOf(toothFor(8, { procedures: [item('apicoectomy')] }))).toMatchObject({ apicoectomy: true, generic: true, genericAdvanced: false });
  });

  it('puts a healing abutment, a locator or a bar on an implant', () => {
    const implant = (kind: DentalProcedureKind) => workOf(toothFor(30, { status: 'implant', procedures: [item(kind, kind === 'bar_attachment' ? { covered_teeth: [30, 31] } : {})] }));
    expect(implant('healing_abutment')).toMatchObject({ abutment: true, generic: false });
    expect(implant('locator_attachment')).toMatchObject({ locator: true });
    expect(implant('bar_attachment')).toMatchObject({ bar: true });
  });

  it('colours work by its material: the latest filling per surface, the latest crown for the ring (FR-038)', () => {
    const w = workOf(
      toothFor(14, {
        procedures: [
          item('filling', { surfaces: ['M', 'O'], material_code: 'amalgam' }, 'a'),
          item('filling', { surfaces: ['O'], material_code: 'composite' }, 'b'),
          item('crown', { material_code: 'zirconia' }, 'c'),
        ],
      }),
    );
    expect(w.fillMaterial.get('M')).toBe('amalgam');
    expect(w.fillMaterial.get('O')).toBe('composite');
    expect(w.ringMaterial).toBe('zirconia');
    expect(w.materials).toEqual({ filling: ['amalgam', 'composite'], crown: ['zirconia'] });
    expect(workLabel('crown', w.materials.crown, t)).toBe('Crown (Zirconia)');
  });

  it('draws free-text material from before 021 exactly as before (scenario 5)', () => {
    const w = workOf(toothFor(14, { procedures: [item('filling', { surfaces: ['O'], material: 'Porcelain' })] }));
    expect(w.fillMaterial.size).toBe(0);
    expect(w.materials).toEqual({});
    expect([...(w.fill as Set<string>)]).toEqual(['O']);
  });

  it('notes a parapulpal pin on a filling', () => {
    expect(workOf(toothFor(19, { procedures: [item('filling', { surfaces: ['O'], parapulpal_pin: true })] })).pin).toBe(true);
  });
});

describe('spanning work — dentures, overdentures and bars over their covered teeth', () => {
  const denture = item('removable_partial_denture', { covered_teeth: [4, 5, 12], material_code: 'acrylic' }, 'rpd');
  const teeth = adultTeeth({ 4: { status: 'missing', procedures: [denture] }, 5: { status: 'missing' }, 12: { status: 'missing', missing_detail: 'closed_gap' } });

  it('hands the denture to every covered tooth and draws its band there (FR-040, scenario 2)', () => {
    const covering = coveringWorkOf(teeth);
    expect([...covering.keys()].sort((a, b) => a - b)).toEqual([5, 12]);
    for (const n of [4, 5, 12]) {
      const tooth = teeth.find((x) => x.tooth_number === n)!;
      expect(workOf(tooth, covering.get(n))).toMatchObject({ denture: { kind: 'removable_partial_denture', material: 'acrylic' }, kinds: ['removable_partial_denture'] });
    }
    expect(workOf(teeth.find((x) => x.tooth_number === 6)!, covering.get(6)).denture).toBeNull();
  });

  it('counts the denture once in the summary however many teeth it covers', () => {
    const summary = summarizeChart(teeth);
    expect(summary.by_kind).toEqual([{ kind: 'removable_partial_denture', teeth: 1 }]);
    const twoArches = adultTeeth({
      4: { status: 'missing', procedures: [denture] },
      20: { status: 'missing', procedures: [item('removable_full_denture', { covered_teeth: [17, 18, 19, 20] }, 'full')] },
    });
    expect(summarizeChart(twoArches).by_kind).toEqual([
      { kind: 'removable_partial_denture', teeth: 1 },
      { kind: 'removable_full_denture', teeth: 1 },
    ]);
  });

  it('joins neighbouring covered teeth into one band; a gap in the cover breaks it', () => {
    const covering = coveringWorkOf(teeth);
    const pairs = spanConnectors(teeth, covering).denture.map(([a, b]) => [a.tooth_number, b.tooth_number].sort((x, y) => x - y).join('-'));
    expect(pairs).toEqual(['4-5']);
  });

  it('names the work, the materials and the missing detail for the legend and the tooltip', () => {
    const { marks, materials } = workLegendOf(teeth);
    expect([...marks]).toEqual(['denture']);
    expect([...materials]).toEqual(['acrylic']);
    expect(detailMarksOf(teeth)).toEqual(new Set(['closed_gap']));
    const twelve = teeth.find((x) => x.tooth_number === 12)!;
    expect(statusText(twelve, t)).toBe('Missing — Closed gap');
    const tooltip = toothTooltip({ tooth: twelve, label: '12', work: workOf(twelve, coveringWorkOf(teeth).get(12)), planned: { kinds: [] }, docCount: 0 }, t);
    expect(tooltip).toContain('Removable partial denture (Acrylic)');
    expect(tooltip).toContain('Missing — Closed gap');
  });

  it('plans spanning work as a marker (planned items carry no covered teeth)', () => {
    expect(plannedWorkOf({ status: 'missing', planned: [{ dental_kind: 'removable_partial_denture', surfaces: [] }] })).toMatchObject({ marker: true, ring: false });
    expect(plannedWorkOf({ status: 'present', planned: [{ dental_kind: 'endo_dressing', surfaces: [] }] })).toMatchObject({ pulp: true, canal: true, marker: false });
    expect(plannedWorkOf({ status: 'present', planned: [{ dental_kind: 'crown_preparation', surfaces: [] }] })).toMatchObject({ marker: true });
  });
});

describe('failed restorations (FR-041, scenario 4)', () => {
  it('places leakage at the margin, defects on their surfaces and open contacts on M or D, worst severity first', () => {
    const failed = failedRestorationsOf([
      conditionFor({ id: 'a', condition: 'crown_margin_leakage', status: 'monitoring' }),
      conditionFor({ id: 'b', condition: 'filling_defect', surfaces: ['O'], detail: 'marginal' }),
      conditionFor({ id: 'c', condition: 'open_contact', surfaces: ['D'], status: 'monitoring' }),
      conditionFor({ id: 'd', condition: 'open_contact', surfaces: ['M'], status: 'treated' }),
    ]);
    expect(failed).toEqual({ leakage: 'monitoring', defects: [{ surface: 'O', severity: 'active' }], contacts: [{ surface: 'D', severity: 'monitoring' }] });
    expect(detailMarksOf([toothFor(3, { conditions: [conditionFor({ condition: 'crown_margin_leakage' })] })])).toEqual(new Set(['leakage']));
  });
});
