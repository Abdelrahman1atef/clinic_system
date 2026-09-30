import type { DentalProcedureKind, PlannedToothItem, Tooth, ToothConditionType } from '../../api/dental';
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
// 016 R8: root-level drawings of the Advanced chart.
const CANAL = new Set<DentalProcedureKind>(['root_canal', 'post_core']);

/** 015 R13 (MVP §10 rule 10): the procedure kind that treats a condition, or null when there is no obvious one. */
export const kindForCondition = (condition: ToothConditionType): DentalProcedureKind | null => {
  switch (condition) {
    case 'caries':
    case 'root_caries':
      return 'filling';
    case 'pulpitis':
    case 'pulp_necrosis':
    case 'periapical_lesion':
      return 'root_canal';
    case 'calculus':
      return 'scaling';
    case 'retained_root':
      return 'extraction';
    default:
      return null;
  }
};

/** 015 R13: what *Treat* hands the procedure dialog — tooth, surfaces, kind and the conditions to resolve. */
export interface InitialTooth {
  tooth_number: number;
  surfaces: string[];
  kind: DentalProcedureKind | null;
  resolves_condition_ids: string[];
}

export interface ToothWork {
  /** Surfaces to fill with the restoration style; `'whole'` when a fill kind recorded no surfaces. */
  fill: ReadonlySet<ToothSurface> | 'whole' | null;
  ring: boolean;
  veneer: boolean;
  pulp: boolean;
  pontic: boolean;
  bridge: boolean;
  /** 016: root canal filling (kinds root_canal, post_core). */
  canal: boolean;
  /** 016: post (kind post_core). */
  post: boolean;
  /** 016: implant fixture (kind implant). */
  implant: boolean;
  /** The tooth has existing work but none with its own drawing — keeps the generic marker. */
  generic: boolean;
  /** Kinds of the work shown on the tooth, in spec order. */
  kinds: DentalProcedureKind[];
}

const NONE: ToothWork = { fill: null, ring: false, veneer: false, pulp: false, pontic: false, bridge: false, canal: false, post: false, implant: false, generic: false, kinds: [] };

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
    canal: work.some((p) => CANAL.has(p.kind)),
    post: present('post_core'),
    implant: present('implant'),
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

/** Pairs of neighbouring teeth (same arch, same dentition) satisfying `hasBridge` — each pair gets a connector. */
const connectorPairs = <T extends Pick<Tooth, 'id' | 'fdi' | 'dentition' | 'status'>>(
  teeth: readonly T[],
  hasBridge: (tooth: T) => boolean,
): [T, T][] => {
  const byLine = new Map<string, { tooth: T; index: number }[]>();
  for (const tooth of teeth) {
    if (!hasBridge(tooth)) continue;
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

/** Pairs of neighbouring teeth that both carry a bridge kind — each pair gets a connector. */
export const bridgeConnectors = <T extends Pick<Tooth, 'id' | 'fdi' | 'dentition' | 'status' | 'procedures'>>(teeth: readonly T[]): [T, T][] =>
  connectorPairs(teeth, (tooth) => workOf(tooth).bridge);

/** 011 US5 (research R17) — same, for the planned layer's dashed connectors. */
export const plannedBridgeConnectors = <T extends Pick<Tooth, 'id' | 'fdi' | 'dentition' | 'status' | 'planned'>>(teeth: readonly T[]): [T, T][] =>
  connectorPairs(teeth, (tooth) => plannedWorkOf(tooth).bridge);

/** 011 US5 (FR-024–FR-027, contract odontogram-planned.md) — the planned-layer counterpart of `workOf`,
 * drawn dashed over the existing work. Unlike `workOf`, `marker` fires whenever *any* item has no shape
 * (scaling, other, or a null kind), even alongside shaped items (crown + scaling → ring and marker); an
 * extraction is a flag of its own and never sets `marker` by itself. */
export interface PlannedWork {
  fill: ReadonlySet<ToothSurface> | 'whole' | null;
  ring: boolean;
  veneer: boolean;
  pulp: boolean;
  pontic: boolean;
  bridge: boolean;
  canal: boolean;
  post: boolean;
  implant: boolean;
  extraction: boolean;
  marker: boolean;
  kinds: DentalProcedureKind[];
}

const NO_PLANNED_WORK: PlannedWork = {
  fill: null, ring: false, veneer: false, pulp: false, pontic: false, bridge: false, canal: false, post: false, implant: false, extraction: false, marker: false, kinds: [],
};

const hasNoShape = (kind: DentalProcedureKind | null): boolean => kind === null || kind === 'scaling' || kind === 'other';

export const plannedWorkOf = (tooth: { status: Tooth['status']; planned?: readonly Pick<PlannedToothItem, 'dental_kind' | 'surfaces'>[] }): PlannedWork => {
  const items = tooth.planned ?? [];
  if (items.length === 0) return NO_PLANNED_WORK;
  const present = (kind: DentalProcedureKind) => items.some((i) => i.dental_kind === kind);
  const kinds = DENTAL_PROCEDURE_KINDS.filter(present);

  // On a missing tooth only a planned implant (ring) or pontic (silhouette + ring) is drawn.
  if (tooth.status === 'missing') {
    const pontic = present('bridge_pontic');
    const ring = pontic || present('implant');
    return { ...NO_PLANNED_WORK, ring, pontic, bridge: pontic, implant: present('implant'), kinds: kinds.filter((k) => k === 'implant' || k === 'bridge_pontic') };
  }

  const fills = items.filter((i) => i.dental_kind && FILL.has(i.dental_kind));
  const fill: PlannedWork['fill'] =
    fills.length === 0 ? null : fills.some((i) => i.surfaces.length === 0) ? 'whole' : new Set(fills.flatMap((i) => i.surfaces as ToothSurface[]));

  return {
    fill,
    ring: items.some((i) => i.dental_kind && RING.has(i.dental_kind)),
    veneer: present('veneer'),
    pulp: items.some((i) => i.dental_kind && PULP.has(i.dental_kind)),
    pontic: present('bridge_pontic'),
    bridge: items.some((i) => i.dental_kind && BRIDGE.has(i.dental_kind)),
    canal: items.some((i) => i.dental_kind && CANAL.has(i.dental_kind)),
    post: present('post_core'),
    implant: present('implant'),
    extraction: present('extraction'),
    marker: items.some((i) => hasNoShape(i.dental_kind)),
    kinds,
  };
};
