import type { DentalProcedureKind, Tooth } from '../../api/dental';
import type { ToothSurface } from './teeth';
import { placementOf } from './geometry';

/** Existing dental work drawn on the odontogram by kind (010 amendment B, research R32, contract odontogram-work.md). */

/** MVP spec v1.2 §10 order — used for pickers, tooltips and tie-breaks. */
export const DENTAL_PROCEDURE_KINDS: readonly DentalProcedureKind[] = [
  'filling', 'sealant', 'crown', 'veneer', 'inlay_onlay', 'root_canal', 'post_core',
  'extraction', 'implant', 'bridge_abutment', 'bridge_pontic', 'scaling', 'other',
];

/** Kinds with their own drawing; extraction, scaling and other only keep the generic marker. */
export const DRAWN_KINDS: readonly DentalProcedureKind[] = [
  'filling', 'sealant', 'inlay_onlay', 'crown', 'veneer', 'root_canal', 'post_core', 'implant', 'bridge_abutment', 'bridge_pontic',
];

const DRAWN = new Set<DentalProcedureKind>(DRAWN_KINDS);
const FILL = new Set<DentalProcedureKind>(['filling', 'sealant', 'inlay_onlay']);
// MVP §10: "crown ring for crown / implant crown / pontic"; a bridge abutment is a crown too.
const RING = new Set<DentalProcedureKind>(['crown', 'implant', 'bridge_abutment', 'bridge_pontic']);
const PULP = new Set<DentalProcedureKind>(['root_canal', 'post_core']);
const BRIDGE = new Set<DentalProcedureKind>(['bridge_abutment', 'bridge_pontic']);

export interface ToothWork {
  /** Surfaces to fill with the restoration style; `'whole'` when a fill kind recorded no surfaces. */
  fill: ReadonlySet<ToothSurface> | 'whole' | null;
  ring: boolean;
  veneer: boolean;
  pulp: boolean;
  pontic: boolean;
  bridge: boolean;
  /** The tooth has existing work but none with its own drawing — keeps the generic marker. */
  generic: boolean;
  /** Kinds of the work shown on the tooth, in spec order. */
  kinds: DentalProcedureKind[];
}

const NONE: ToothWork = { fill: null, ring: false, veneer: false, pulp: false, pontic: false, bridge: false, generic: false, kinds: [] };

export const workOf = (tooth: Pick<Tooth, 'status' | 'procedures'>): ToothWork => {
  const work = tooth.procedures ?? [];
  if (work.length === 0) return NONE;
  const present = (kind: DentalProcedureKind) => work.some((p) => p.kind === kind);

  // On a missing tooth only a pontic is drawn; earlier work stays in the history (spec edge case).
  if (tooth.status === 'missing') {
    const pontic = present('bridge_pontic');
    return { ...NONE, ring: pontic, pontic, bridge: pontic, kinds: pontic ? ['bridge_pontic'] : [] };
  }

  const fills = work.filter((p) => FILL.has(p.kind));
  const fill: ToothWork['fill'] =
    fills.length === 0 ? null : fills.some((p) => p.surfaces.length === 0) ? 'whole' : new Set(fills.flatMap((p) => p.surfaces as ToothSurface[]));

  return {
    fill,
    ring: work.some((p) => RING.has(p.kind)),
    veneer: present('veneer'),
    pulp: work.some((p) => PULP.has(p.kind)),
    pontic: present('bridge_pontic'),
    bridge: work.some((p) => BRIDGE.has(p.kind)),
    generic: !work.some((p) => DRAWN.has(p.kind)),
    kinds: DENTAL_PROCEDURE_KINDS.filter(present),
  };
};

/** Position along the arch, from the patient's right to left: upper 1-8…1-1 then 2-1…2-8, lower 4-8…4-1
 * then 3-1…3-8 (deciduous 1-5 likewise). Teeth one step apart on the same arch and dentition are neighbours. */
const archPosition = (tooth: Pick<Tooth, 'fdi' | 'dentition'>) => {
  const { quadrant, slot } = placementOf(tooth.fdi);
  const size = tooth.dentition === 'deciduous' ? 5 : 8;
  const upper = quadrant === 1 || quadrant === 2;
  const rightSide = quadrant === 1 || quadrant === 4;
  return {
    line: `${upper ? 'upper' : 'lower'}-${tooth.dentition}`,
    index: rightSide ? size - slot : size + slot - 1,
  };
};

/** Pairs of neighbouring teeth that both carry a bridge kind — each pair gets a connector. */
export const bridgeConnectors = <T extends Pick<Tooth, 'id' | 'fdi' | 'dentition' | 'status' | 'procedures'>>(teeth: readonly T[]): [T, T][] => {
  const byLine = new Map<string, { tooth: T; index: number }[]>();
  for (const tooth of teeth) {
    if (!workOf(tooth).bridge) continue;
    const { line, index } = archPosition(tooth);
    byLine.set(line, [...(byLine.get(line) ?? []), { tooth, index }]);
  }
  const pairs: [T, T][] = [];
  for (const members of byLine.values()) {
    const sorted = [...members].sort((a, b) => a.index - b.index);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].index - sorted[i - 1].index === 1) pairs.push([sorted[i - 1].tooth, sorted[i].tooth]);
    }
  }
  return pairs;
};
