import { describe, it, expect } from 'vitest';
import { DENTAL_PROCEDURE_KINDS, bridgeConnectors, kindForCondition, plannedWorkOf, workOf } from '../../../components/dental/work';
import type { DentalProcedureKind, PlannedToothItem } from '../../../api/dental';
import { toothFor, workFor } from './fixtures';

const plannedFor = (kind: DentalProcedureKind | null, surfaces: string[] = [], id = `p-${kind}-${surfaces.join('')}`): Pick<PlannedToothItem, 'dental_kind' | 'surfaces'> & { id: string } => ({
  id, dental_kind: kind, surfaces,
});

const withWork = (number: number, ...items: ReturnType<typeof workFor>[]) => toothFor(number, { procedures: items, procedure_count: items.length });
/** Connector pairs as "low-high" tooth numbers, sorted — the arch order itself is an implementation detail. */
const pairs = (teeth: ReturnType<typeof toothFor>[]) =>
  bridgeConnectors(teeth)
    .map(([a, b]) => [a.tooth_number, b.tooth_number].sort((x, y) => x - y).join('-'))
    .sort();

describe('workOf (FR-037, contract odontogram-work.md)', () => {
  const flags = (kind: DentalProcedureKind) => {
    const w = workOf(withWork(14, workFor(kind, ['O'])));
    return { fill: w.fill !== null, ring: w.ring, veneer: w.veneer, pulp: w.pulp, pontic: w.pontic, bridge: w.bridge, generic: w.generic };
  };
  const none = { fill: false, ring: false, veneer: false, pulp: false, pontic: false, bridge: false, generic: false };

  it('maps each of the 13 v1.2 kinds to its drawing (the 11 v1.16 kinds: work.021.test.ts)', () => {
    expect(DENTAL_PROCEDURE_KINDS).toHaveLength(24);
    expect(flags('filling')).toEqual({ ...none, fill: true });
    expect(flags('sealant')).toEqual({ ...none, fill: true });
    expect(flags('inlay_onlay')).toEqual({ ...none, fill: true });
    expect(flags('crown')).toEqual({ ...none, ring: true });
    expect(flags('implant')).toEqual({ ...none, ring: true });
    expect(flags('bridge_abutment')).toEqual({ ...none, ring: true, bridge: true });
    expect(flags('bridge_pontic')).toEqual({ ...none, ring: true, pontic: true, bridge: true });
    expect(flags('veneer')).toEqual({ ...none, veneer: true });
    expect(flags('root_canal')).toEqual({ ...none, pulp: true });
    expect(flags('post_core')).toEqual({ ...none, pulp: true });
    expect(flags('extraction')).toEqual({ ...none, generic: true });
    expect(flags('scaling')).toEqual({ ...none, generic: true });
    expect(flags('other')).toEqual({ ...none, generic: true });
  });

  it('unions the surfaces of several fillings; any whole-tooth fill covers the crown', () => {
    const union = workOf(withWork(14, workFor('filling', ['M', 'O'], 'a'), workFor('sealant', ['D'], 'b')));
    expect([...(union.fill as Set<string>)].sort()).toEqual(['D', 'M', 'O']);
    expect(workOf(withWork(14, workFor('filling', ['M'], 'a'), workFor('filling', [], 'b'))).fill).toBe('whole');
  });

  it('combines layers and lists kinds in spec order', () => {
    const w = workOf(withWork(19, workFor('crown', [], 'a'), workFor('root_canal', [], 'b'), workFor('post_core', [], 'c')));
    expect(w).toMatchObject({ ring: true, pulp: true, generic: false, kinds: ['crown', 'root_canal', 'post_core'] });
  });

  it('keeps the generic marker only when no work has its own drawing', () => {
    expect(workOf(withWork(3, workFor('other', [], 'a'), workFor('scaling', [], 'b'))).generic).toBe(true);
    expect(workOf(withWork(3, workFor('other', [], 'a'), workFor('crown', [], 'b'))).generic).toBe(false);
    expect(workOf(toothFor(3)).generic).toBe(false);
  });

  it('draws only a pontic (with its ring) on a missing tooth', () => {
    const extracted = workOf({ ...withWork(30, workFor('filling', ['O'], 'a'), workFor('extraction', [], 'b')), status: 'missing' });
    expect(extracted).toMatchObject({ fill: null, ring: false, generic: false, kinds: [] });
    const pontic = workOf({ ...withWork(30, workFor('bridge_pontic')), status: 'missing' });
    expect(pontic).toMatchObject({ pontic: true, ring: true, bridge: true, kinds: ['bridge_pontic'] });
  });
});

describe('plannedWorkOf (011 US5, contract odontogram-planned.md)', () => {
  it('draws an implant on a missing tooth as a ring, and a pontic as pontic + ring', () => {
    const implant = plannedWorkOf({ status: 'missing', planned: [plannedFor('implant')] });
    expect(implant).toMatchObject({ ring: true, pontic: false });

    const pontic = plannedWorkOf({ status: 'missing', planned: [plannedFor('bridge_pontic')] });
    expect(pontic).toMatchObject({ ring: true, pontic: true, bridge: true });
  });

  it('draws nothing for a planned filling on a missing tooth', () => {
    const filling = plannedWorkOf({ status: 'missing', planned: [plannedFor('filling', ['O'])] });
    expect(filling).toMatchObject({ fill: null, ring: false, pontic: false, kinds: [] });
  });

  it('sets extraction without marker', () => {
    const w = plannedWorkOf({ status: 'present', planned: [plannedFor('extraction')] });
    expect(w.extraction).toBe(true);
    expect(w.marker).toBe(false);
  });

  it('sets marker for scaling or a null kind', () => {
    expect(plannedWorkOf({ status: 'present', planned: [plannedFor('scaling')] }).marker).toBe(true);
    expect(plannedWorkOf({ status: 'present', planned: [plannedFor(null)] }).marker).toBe(true);
  });

  it('crown + scaling gives both a ring and a marker', () => {
    const w = plannedWorkOf({ status: 'present', planned: [plannedFor('crown', [], 'a'), plannedFor('scaling', [], 'b')] });
    expect(w.ring).toBe(true);
    expect(w.marker).toBe(true);
  });

  it('matches workOf\'s fill/ring rules on a present tooth', () => {
    const filling = plannedWorkOf({ status: 'present', planned: [plannedFor('filling', ['M', 'O'])] });
    expect([...(filling.fill as Set<string>)].sort()).toEqual(['M', 'O']);
    const crown = plannedWorkOf({ status: 'present', planned: [plannedFor('crown')] });
    expect(crown.ring).toBe(true);
    const veneer = plannedWorkOf({ status: 'present', planned: [plannedFor('veneer')] });
    expect(veneer.veneer).toBe(true);
    const pulp = plannedWorkOf({ status: 'present', planned: [plannedFor('root_canal')] });
    expect(pulp.pulp).toBe(true);
  });
});

describe('bridgeConnectors (FR-037)', () => {
  it('joins neighbouring bridge units: 29–30–31 gives two connectors, 28 stays apart', () => {
    const teeth = [
      toothFor(28),
      withWork(29, workFor('bridge_abutment')),
      { ...withWork(30, workFor('bridge_pontic')), status: 'missing' as const },
      withWork(31, workFor('bridge_abutment')),
    ];
    expect(pairs(teeth)).toEqual(['29-30', '30-31']);
  });

  it('joins across the midline but never across arches or dentitions', () => {
    expect(pairs([withWork(8, workFor('bridge_abutment')), withWork(9, workFor('bridge_abutment'))])).toEqual(['8-9']);
    expect(pairs([withWork(24, workFor('bridge_abutment')), withWork(25, workFor('bridge_pontic'))])).toEqual(['24-25']);
    expect(pairs([withWork(16, workFor('bridge_abutment')), withWork(17, workFor('bridge_abutment'))])).toEqual([]);
    // Permanent 8 (FDI 11) and deciduous 51 (A) share the same arch position but not the same ring.
    expect(pairs([withWork(8, workFor('bridge_abutment')), withWork(51, workFor('bridge_abutment'))])).toEqual([]);
    expect(pairs([withWork(51, workFor('bridge_abutment')), withWork(61, workFor('bridge_abutment'))])).toEqual(['51-61']);
  });

  it('a gap breaks the chain: a missing tooth without a pontic', () => {
    const teeth = [withWork(29, workFor('bridge_abutment')), { ...toothFor(30), status: 'missing' as const }, withWork(31, workFor('bridge_abutment'))];
    expect(pairs(teeth)).toEqual([]);
  });
});

/** 015 R13 (MVP §10 rule 10) — the procedure kind *Treat* suggests for a condition. */
describe('kindForCondition', () => {
  it.each([
    ['caries', 'filling'],
    ['root_caries', 'filling'],
    ['pulpitis', 'root_canal'],
    ['pulp_necrosis', 'root_canal'],
    ['periapical_lesion', 'root_canal'],
    ['calculus', 'scaling'],
    ['retained_root', 'extraction'],
  ] as const)('%s -> %s', (condition, kind) => {
    expect(kindForCondition(condition)).toBe(kind);
  });

  it.each(['fracture', 'abscess', 'periodontitis', 'erosion', 'other', 'attrition', 'abrasion', 'abfraction', 'discoloration', 'resorption'] as const)(
    '%s has no obvious kind',
    (condition) => {
      expect(kindForCondition(condition)).toBeNull();
    },
  );
});

describe('016 root-level flags', () => {
  const w = (kind: string) => ({ id: kind, kind, surfaces: [] }) as never;
  const item = (kind: string) => ({ dental_kind: kind, surfaces: [] }) as never;
  it('sets canal, post and implant from the kind', () => {
    expect(workOf({ status: 'present', procedures: [w('root_canal')] })).toMatchObject({ canal: true, post: false, implant: false });
    expect(workOf({ status: 'present', procedures: [w('post_core')] })).toMatchObject({ canal: true, post: true });
    expect(workOf({ status: 'present', procedures: [w('implant')] })).toMatchObject({ implant: true, canal: false });
    expect(workOf({ status: 'present', procedures: [w('filling')] })).toMatchObject({ canal: false, post: false, implant: false });
  });
  it('does the same for planned work, including an implant on a missing tooth', () => {
    expect(plannedWorkOf({ status: 'present', planned: [item('post_core')] })).toMatchObject({ canal: true, post: true });
    expect(plannedWorkOf({ status: 'missing', planned: [item('implant')] })).toMatchObject({ implant: true });
  });
});
