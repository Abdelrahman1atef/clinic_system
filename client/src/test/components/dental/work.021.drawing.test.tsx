import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import Odontogram from '../../../components/dental/Odontogram';
import AnatomicalChart from '../../../components/dental/anatomical/AnatomicalChart';
import type { DentalProcedureKind, Tooth, ToothWorkItem } from '../../../api/dental';
import { conditionFor, toothFor } from './fixtures';

const item = (kind: DentalProcedureKind, extra: Partial<ToothWorkItem> = {}, id = `w-${kind}`): ToothWorkItem => ({ id, kind, surfaces: [], ...extra });
const basic = (teeth: Tooth[]) => render(<Odontogram teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />).container;
const advanced = (teeth: Tooth[]) => render(<AnatomicalChart teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />).container;
const toothOf = (c: HTMLElement, n: number) => c.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;
const legendKeys = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-legend]')).map((li) => li.getAttribute('data-legend'));

/** 021 US6 (FR-040–FR-044, MVP v1.16 *drawing additions*): every new kind, material and state in both chart styles. */
describe.each([
  ['Basic', basic],
  ['Advanced', advanced],
] as const)('%s chart — restorations, prosthetics and endodontics (021 US6)', (style, draw) => {
  it('draws a crown preparation as a stump, and no stump once a crown is recorded', () => {
    const c = draw([toothFor(3, { procedures: [item('crown_preparation')] }), toothFor(14, { procedures: [item('crown_preparation', {}, 'p'), item('crown', {}, 'c')] })]);
    expect(toothOf(c, 3).querySelector('[data-work="prep"]')).not.toBeNull();
    expect(toothOf(c, 14).querySelector('[data-work="prep"]')).toBeNull();
    expect(legendKeys(c)).toContain('prep');
  });

  it('draws the canal partly filled for a dressing (hatched) and an incomplete root filling; a root filling replaces the dressing', () => {
    const c = draw([
      toothFor(8, { procedures: [item('endo_dressing')] }),
      toothFor(9, { procedures: [item('root_filling_incomplete')] }),
      toothFor(10, { procedures: [item('endo_dressing', {}, 'd'), item('root_canal', {}, 'r')] }),
    ]);
    const partial = style === 'Basic' ? 'pulp-partial' : 'canal-partial';
    const full = style === 'Basic' ? 'pulp' : 'canal';
    expect(toothOf(c, 8).querySelector(`[data-work="${partial}"]`)).toHaveAttribute('data-endo', 'dressing');
    expect(toothOf(c, 9).querySelector(`[data-work="${partial}"]`)).toHaveAttribute('data-endo', 'incomplete');
    expect(toothOf(c, 10).querySelector(`[data-work="${partial}"]`)).toBeNull();
    expect(toothOf(c, 10).querySelector(`[data-work="${full}"]`)).not.toBeNull();
    if (style === 'Advanced') expect(toothOf(c, 8).querySelector('[data-work="canal-partial"] path')!.getAttribute('fill')).toMatch(/^url\(#.+-hatch\)$/);
  });

  it('cuts the root tip for an apicoectomy (Advanced); Basic keeps the generic marker', () => {
    const c = draw([toothFor(8, { procedures: [item('apicoectomy')] })]);
    if (style === 'Advanced') {
      expect(toothOf(c, 8).querySelector('[data-work="apicoectomy"]')).not.toBeNull();
      expect(toothOf(c, 8).querySelector('[data-marker="procedure"]')).toBeNull();
    } else {
      expect(toothOf(c, 8).querySelector('[data-work="apicoectomy"]')).toBeNull();
      expect(toothOf(c, 8).querySelector('[data-marker="procedure"]')).not.toBeNull();
    }
  });

  it('puts a healing abutment, a locator stud and a bar on the fixture', () => {
    const c = draw([
      toothFor(19, { status: 'implant', procedures: [item('healing_abutment')] }),
      toothFor(30, { status: 'implant', procedures: [item('locator_attachment')] }),
      toothFor(3, { status: 'implant', procedures: [item('bar_attachment', { covered_teeth: [3, 4, 5] })] }),
      toothFor(4, { status: 'missing' }),
      toothFor(5, { status: 'implant' }),
    ]);
    expect(toothOf(c, 19).querySelector('[data-work="abutment"]')).not.toBeNull();
    expect(toothOf(c, 30).querySelector('[data-work="locator"]')).not.toBeNull();
    for (const n of [3, 4, 5]) expect(toothOf(c, n).querySelector('[data-work="bar"]')).not.toBeNull();
    expect(legendKeys(c)).toEqual(expect.arrayContaining(['abutment', 'locator', 'bar']));
  });

  it('draws a denture band with a dashed edge over every covered tooth, in its material (scenario 2)', () => {
    const c = draw([
      toothFor(4, { status: 'missing', procedures: [item('removable_partial_denture', { covered_teeth: [4, 5, 12], material_code: 'acrylic' })] }),
      toothFor(5, { status: 'missing' }),
      toothFor(6),
      toothFor(12, { status: 'missing' }),
    ]);
    for (const n of [4, 5, 12]) {
      const band = toothOf(c, n).querySelector('[data-work="denture"]')!;
      expect(band).not.toBeNull();
      expect(band).toHaveAttribute('data-removable', 'true');
      expect(band).toHaveAttribute('data-material', 'acrylic');
      expect(band.outerHTML).toContain('fill-material-acrylic');
      expect(band.outerHTML).toMatch(/stroke-dasharray/);
    }
    expect(toothOf(c, 6).querySelector('[data-work="denture"]')).toBeNull();
    // The covered gaps are denture teeth, not crossed-out ghosts.
    expect(toothOf(c, 5).querySelector('[data-work="denture-tooth"]')).not.toBeNull();
    expect(legendKeys(c)).toEqual(expect.arrayContaining(['denture', 'material-acrylic']));
    if (style === 'Basic') expect(c.querySelector('[data-denture-connector]')).not.toBeNull();
  });

  it('fills restorations in their material colour and names it in the legend; free text keeps the accent (FR-038, scenario 5)', () => {
    const c = draw([
      toothFor(14, { procedures: [item('filling', { surfaces: ['O'], material_code: 'composite' })] }),
      toothFor(3, { procedures: [item('filling', { surfaces: ['O'], material: 'Porcelain' })] }),
    ]);
    const composite = toothOf(c, 14).querySelector('[data-work="fill"][data-fill-surface="O"]')!;
    expect(composite).toHaveAttribute('data-material', 'composite');
    expect(composite.getAttribute('class')).toContain('fill-material-composite');
    const legacy = toothOf(c, 3).querySelector('[data-work="fill"][data-fill-surface="O"]')!;
    expect(legacy).not.toHaveAttribute('data-material');
    expect(legacy.getAttribute('class')).toContain('fill-accent');
    expect(legendKeys(c)).toContain('material-composite');
  });

  it('draws crown-margin leakage at the margin, a filling defect on its surface and an open contact on its side (scenario 4)', () => {
    const c = draw([
      toothFor(3, { procedures: [item('crown')], conditions: [conditionFor({ id: 'l', condition: 'crown_margin_leakage' })] }),
      toothFor(14, { conditions: [conditionFor({ id: 'f', condition: 'filling_defect', surfaces: ['O'], detail: 'fracture' }), conditionFor({ id: 'o', condition: 'open_contact', surfaces: ['M'] })] }),
    ]);
    expect(toothOf(c, 3).querySelector('[data-detail="leakage"]')).not.toBeNull();
    expect(toothOf(c, 14).querySelector('[data-detail="filling_defect"]')).toHaveAttribute('data-defect-surface', 'O');
    expect(toothOf(c, 14).querySelector('[data-detail="open_contact"]')).toHaveAttribute('data-contact-surface', 'M');
    expect(legendKeys(c)).toEqual(expect.arrayContaining(['leakage', 'filling_defect', 'open_contact']));
  });

  it('draws a fresh socket as an open socket and a closed gap without a ghost (missing detail)', () => {
    const c = draw([toothFor(30, { status: 'missing', missing_detail: 'fresh_socket' }), toothFor(19, { status: 'missing', missing_detail: 'closed_gap' }), toothFor(18, { status: 'missing' })]);
    expect(toothOf(c, 30).querySelector('[data-missing-detail="fresh_socket"]')).not.toBeNull();
    expect(toothOf(c, 19).querySelector('[data-missing-detail="closed_gap"]')).not.toBeNull();
    expect(toothOf(c, 18).querySelector('[data-missing-detail]')).toBeNull();
    expect(legendKeys(c)).toEqual(expect.arrayContaining(['fresh_socket', 'closed_gap']));
  });
});
