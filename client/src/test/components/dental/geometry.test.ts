import { describe, expect, it } from 'vitest';
import {
  GROUP_FILTERS, REGION_FILTERS, STATUS_FILTERS, WISDOM_TEETH, hasRecord, selectRegion, visibleTeeth, type RegionFilter,
} from '../../../components/dental/geometry';
import { DECIDUOUS_TEETH } from '../../../components/dental/teeth';
import { adultTeeth, conditionFor, toothFor, workFor } from './fixtures';

const numbersOf = (ids: string[]) => ids.map((id) => Number(id.slice(1))).sort((a, b) => a - b);
const select = (teeth: Parameters<typeof selectRegion>[0], ...filters: RegionFilter[]) => numbersOf(selectRegion(teeth, new Set(filters)));

/**
 * 021 US8 (FR-051, FR-052, MVP v1.16 §10 rule 22, research R17): quick selection by status (implants, missing, primary,
 * permanent) and by group (front six and molars of each jaw) next to the 010 regions; wisdom teeth hidden per user unless
 * they carry a record or are selected.
 */
describe('geometry — status and group filters', () => {
  // A mixed mouth: 4 and 13 implants, 1 and 30 missing, the deciduous set alongside the permanent one.
  const mouth = [
    ...adultTeeth({ 4: { status: 'implant' }, 13: { status: 'implant' }, 1: { status: 'missing' }, 30: { status: 'missing' } }),
    ...DECIDUOUS_TEETH.map((info) => toothFor(info.number, info.number === 85 ? { status: 'missing' } : {})),
  ];

  it('offers the new filters after the existing regions', () => {
    expect(STATUS_FILTERS).toEqual(['implants', 'missing', 'primary', 'permanent']);
    expect(GROUP_FILTERS).toEqual(['upper_front', 'lower_front', 'upper_molars', 'lower_molars']);
    expect(REGION_FILTERS).toEqual(['upper', 'lower', 'ur', 'ul', 'll', 'lr', 'anterior', 'posterior']);
  });

  it('selects implants, and missing teeth only through the Missing filter', () => {
    expect(select(mouth, 'implants')).toEqual([4, 13]);
    expect(select(mouth, 'missing')).toEqual([1, 30, 85]);
    expect(select(mouth, 'upper')).not.toContain(1);
  });

  it('selects the primary or the permanent teeth that are present', () => {
    expect(select(mouth, 'primary')).toEqual(DECIDUOUS_TEETH.map((t) => t.number).filter((n) => n !== 85).sort((a, b) => a - b));
    const permanent = select(mouth, 'permanent');
    expect(permanent).toHaveLength(30);
    expect(permanent).not.toContain(1);
    expect(permanent).not.toContain(51);
  });

  it('selects the front six and the molars of each jaw (primary molars included)', () => {
    expect(select(mouth, 'upper_front')).toEqual([6, 7, 8, 9, 10, 11, 51, 52, 53, 61, 62, 63]);
    expect(select(mouth, 'lower_front')).toEqual([22, 23, 24, 25, 26, 27, 71, 72, 73, 81, 82, 83]);
    expect(select(mouth, 'upper_molars')).toEqual([2, 3, 14, 15, 16, 54, 55, 64, 65]);
    expect(select(mouth, 'lower_molars')).toEqual([17, 18, 19, 31, 32, 74, 75, 84]);
  });

  it('combines filters: every active one must match', () => {
    expect(select(mouth, 'upper', 'implants')).toEqual([4, 13]);
    expect(select(mouth, 'ur', 'implants')).toEqual([4]);
    expect(select(mouth, 'upper_front', 'permanent')).toEqual([6, 7, 8, 9, 10, 11]);
    expect(select(mouth, 'missing', 'lower')).toEqual([30, 85]);
  });
});

describe('geometry — hidden wisdom teeth', () => {
  it('names the four wisdom teeth', () => {
    expect([...WISDOM_TEETH]).toEqual([1, 16, 17, 32]);
  });

  it('counts conditions, work, plans, implants, impactions, notes, mobility and ortho markers as a record — absence is not one', () => {
    expect(hasRecord(toothFor(32))).toBe(false);
    expect(hasRecord(toothFor(32, { status: 'missing' }))).toBe(false);
    expect(hasRecord(toothFor(32, { status: 'unerupted' }))).toBe(false);
    expect(hasRecord(toothFor(32, { conditions: [conditionFor({ status: 'treated' })] }))).toBe(true);
    expect(hasRecord(toothFor(32, { procedures: [workFor('extraction')] }))).toBe(true);
    expect(hasRecord(toothFor(32, { planned: [{ id: 'p', plan_id: 'pl', plan_number: 'TP-1', name: 'Extraction', dental_kind: 'extraction', surfaces: [], status: 'planned', scheduled_date: null }] }))).toBe(true);
    expect(hasRecord(toothFor(32, { status: 'impacted' }))).toBe(true);
    expect(hasRecord(toothFor(32, { status: 'implant' }))).toBe(true);
    expect(hasRecord(toothFor(32, { notes: 'Watch' }))).toBe(true);
    expect(hasRecord(toothFor(32, { mobility: 1 }))).toBe(true);
    expect(hasRecord(toothFor(32, { ortho_appliance: 'band' }))).toBe(true);
  });

  it('hides the wisdom teeth without a record, keeps one with a condition and one that is selected', () => {
    const teeth = adultTeeth({ 32: { conditions: [conditionFor({ tooth_record_id: 't32' })] } });
    const shown = visibleTeeth(teeth, { hideWisdom: true, selectedIds: ['t16'] }).map((t) => t.tooth_number);
    expect(shown).toContain(32);
    expect(shown).toContain(16);
    expect(shown).not.toContain(1);
    expect(shown).not.toContain(17);
    expect(shown).toHaveLength(30);
  });

  it('keeps a wisdom tooth that spanning work covers', () => {
    const denture = { ...workFor('removable_partial_denture'), covered_teeth: [17, 18, 19] };
    const teeth = adultTeeth({ 17: { status: 'missing' }, 18: { status: 'missing' }, 19: { procedures: [denture] } });
    expect(visibleTeeth(teeth, { hideWisdom: true }).map((t) => t.tooth_number)).toContain(17);
  });

  it('shows every tooth when the preference is off, and one arch when asked', () => {
    const teeth = adultTeeth();
    expect(visibleTeeth(teeth, { hideWisdom: false })).toHaveLength(32);
    expect(visibleTeeth(teeth, { hideWisdom: false, arch: 'upper' }).map((t) => t.tooth_number)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(visibleTeeth(teeth, { hideWisdom: true, arch: 'lower' }).map((t) => t.tooth_number)).toEqual(Array.from({ length: 14 }, (_, i) => i + 18));
  });
});
