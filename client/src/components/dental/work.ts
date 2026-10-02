import type { DentalMaterial, DentalProcedureKind, PlannedToothItem, Tooth, ToothConditionType, ToothWorkItem } from '../../api/dental';
import type { ToothSurface } from './teeth';
import { placementOf } from './geometry';
import { COVERED_TEETH_KINDS, REMOVABLE_KINDS } from './rules';

/** Existing dental work drawn on the odontogram by kind (010 amendment B, research R32, contract odontogram-work.md). */

/**
 * Every kind for pickers, tooltips and tie-breaks: the v1.2 kinds in MVP §10 order with the eleven v1.16 kinds placed
 * beside their family (021 US6) — restorations, endodontics, surgery and implants, fixed and removable prostheses —
 * and `other` last.
 */
export const DENTAL_PROCEDURE_KINDS: readonly DentalProcedureKind[] = [
  'filling', 'sealant', 'crown', 'crown_preparation', 'veneer', 'inlay_onlay',
  'root_canal', 'endo_dressing', 'root_filling_incomplete', 'post_core', 'apicoectomy',
  'extraction', 'implant', 'healing_abutment', 'locator_attachment', 'bar_attachment',
  'bridge_abutment', 'bridge_pontic', 'removable_partial_denture', 'removable_full_denture', 'locator_overdenture', 'bar_overdenture',
  'scaling', 'other',
];

/** Kinds with their own drawing; extraction, scaling and other only keep the generic marker. */
export const DRAWN_KINDS: readonly DentalProcedureKind[] = DENTAL_PROCEDURE_KINDS.filter((kind) => !['extraction', 'scaling', 'other'].includes(kind));

const DRAWN = new Set<DentalProcedureKind>(DRAWN_KINDS);
/** MVP v1.16: the Basic style draws the crown-level part only — an apicoectomy has none, so Basic keeps the marker. */
const BASIC_DRAWN = new Set<DentalProcedureKind>(DRAWN_KINDS.filter((kind) => kind !== 'apicoectomy'));
const FILL = new Set<DentalProcedureKind>(['filling', 'sealant', 'inlay_onlay']);
// MVP §10: "crown ring for crown / implant crown / pontic"; a bridge abutment is a crown too.
const RING = new Set<DentalProcedureKind>(['crown', 'implant', 'bridge_abutment', 'bridge_pontic']);
const CROWNED = new Set<DentalProcedureKind>(['crown', 'bridge_abutment']);
const RING_MATERIAL = new Set<DentalProcedureKind>(['crown', 'bridge_abutment', 'bridge_pontic']);
const BRIDGE = new Set<DentalProcedureKind>(['bridge_abutment', 'bridge_pontic']);
/** 021 US6: spanning work, drawn on every tooth it covers (its row sits on the lowest). */
const SPANNING = new Set<string>(COVERED_TEETH_KINDS);
const REMOVABLE = new Set<string>(REMOVABLE_KINDS);

/** FR-044: the root canal's state follows the latest endodontic work — a dressing is a root canal in progress. */
export type EndoState = 'complete' | 'incomplete' | 'dressing';
const ENDO_STATE: Partial<Record<DentalProcedureKind, EndoState>> = {
  root_canal: 'complete', post_core: 'complete', root_filling_incomplete: 'incomplete', endo_dressing: 'dressing',
};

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

// ---- 021 US6: material colours (tokens `--color-material-*`, R16) ---------------------------------------------------

/** Token classes per material — written out so the build keeps them. */
export const MATERIAL_FILL: Record<DentalMaterial, string> = {
  amalgam: 'fill-material-amalgam', composite: 'fill-material-composite', glass_ionomer: 'fill-material-glass-ionomer',
  temporary: 'fill-material-temporary', lithium_disilicate: 'fill-material-lithium-disilicate', gold: 'fill-material-gold',
  zirconia: 'fill-material-zirconia', metal: 'fill-material-metal', metal_ceramic: 'fill-material-metal-ceramic',
  telescopic: 'fill-material-telescopic', fibre: 'fill-material-fibre', acrylic: 'fill-material-acrylic', metal_framework: 'fill-material-metal-framework',
};
export const MATERIAL_STROKE: Record<DentalMaterial, string> = {
  amalgam: 'stroke-material-amalgam', composite: 'stroke-material-composite', glass_ionomer: 'stroke-material-glass-ionomer',
  temporary: 'stroke-material-temporary', lithium_disilicate: 'stroke-material-lithium-disilicate', gold: 'stroke-material-gold',
  zirconia: 'stroke-material-zirconia', metal: 'stroke-material-metal', metal_ceramic: 'stroke-material-metal-ceramic',
  telescopic: 'stroke-material-telescopic', fibre: 'stroke-material-fibre', acrylic: 'stroke-material-acrylic', metal_framework: 'stroke-material-metal-framework',
};
export const MATERIAL_SWATCH: Record<DentalMaterial, string> = {
  amalgam: 'bg-material-amalgam', composite: 'bg-material-composite', glass_ionomer: 'bg-material-glass-ionomer',
  temporary: 'bg-material-temporary', lithium_disilicate: 'bg-material-lithium-disilicate', gold: 'bg-material-gold',
  zirconia: 'bg-material-zirconia', metal: 'bg-material-metal', metal_ceramic: 'bg-material-metal-ceramic',
  telescopic: 'bg-material-telescopic', fibre: 'bg-material-fibre', acrylic: 'bg-material-acrylic', metal_framework: 'bg-material-metal-framework',
};

/** The fill class of a restoration: its material's colour, or the accent when none is recorded. */
export const fillClassOf = (material: DentalMaterial | null | undefined) => (material ? MATERIAL_FILL[material] : 'fill-accent');

export interface ToothWork {
  /** Surfaces to fill with the restoration style; `'whole'` when a fill kind recorded no surfaces. */
  fill: ReadonlySet<ToothSurface> | 'whole' | null;
  /** 021 US6: the material of each filled surface (`whole` for a whole-tooth fill), from the latest fill covering it. */
  fillMaterial: ReadonlyMap<ToothSurface | 'whole', DentalMaterial>;
  ring: boolean;
  /** 021 US6: the material of the latest crown, bridge unit or pontic (the ring and the Advanced cap). */
  ringMaterial: DentalMaterial | null;
  veneer: boolean;
  /** A completed root canal (root canal or post) — the Basic pulp mark. */
  pulp: boolean;
  pontic: boolean;
  bridge: boolean;
  /** 016: root canal filling (kinds root_canal, post_core). */
  canal: boolean;
  /** 016: post (kind post_core). */
  post: boolean;
  /** 016: implant fixture (kind implant). */
  implant: boolean;
  /** 021 US6 (FR-044): the root canal's state from the latest endodontic work. */
  endo: EndoState | null;
  /** 021 US6: prepared for a crown and not crowned yet — drawn as a reduced stump. */
  prep: boolean;
  /** 021 US6: the root tip cut off (Advanced only). */
  apicoectomy: boolean;
  /** 021 US6: a healing abutment / a locator stud on the fixture. */
  abutment: boolean;
  locator: boolean;
  /** 021 US6: a bar over this tooth (its own or one covering it). */
  bar: boolean;
  /** 021 US6: a denture or overdenture covering this tooth — a band with a dashed edge, in its material. */
  denture: { kind: DentalProcedureKind; material: DentalMaterial | null } | null;
  /** 021 US6: a filling on the tooth notes a parapulpal pin. */
  pin: boolean;
  /** The tooth has existing work but none with a Basic drawing — keeps the generic marker. */
  generic: boolean;
  /** 021 US6: the same for the Advanced style (an apicoectomy is drawn there). */
  genericAdvanced: boolean;
  /** Kinds of the work shown on the tooth, in `DENTAL_PROCEDURE_KINDS` order (a dressing a root filling replaced is not shown). */
  kinds: DentalProcedureKind[];
  /** 021 US6: the materials recorded for each shown kind (tooltip, legend). */
  materials: Partial<Record<DentalProcedureKind, DentalMaterial[]>>;
}

const NONE: ToothWork = {
  fill: null, fillMaterial: new Map(), ring: false, ringMaterial: null, veneer: false, pulp: false, pontic: false, bridge: false, canal: false, post: false,
  implant: false, endo: null, prep: false, apicoectomy: false, abutment: false, locator: false, bar: false, denture: null, pin: false, generic: false,
  genericAdvanced: false, kinds: [], materials: {},
};

const latest = <T>(items: readonly T[]): T | undefined => items[items.length - 1];

const materialsOf = (items: readonly ToothWorkItem[], kinds: readonly DentalProcedureKind[]) => {
  const out: Partial<Record<DentalProcedureKind, DentalMaterial[]>> = {};
  for (const item of items) {
    if (!kinds.includes(item.kind) || !item.material_code) continue;
    const list = out[item.kind] ?? [];
    if (!list.includes(item.material_code)) out[item.kind] = [...list, item.material_code];
  }
  return out;
};

const dentureOf = (spans: readonly ToothWorkItem[]): ToothWork['denture'] => {
  const item = latest(spans.filter((p) => REMOVABLE.has(p.kind)));
  return item ? { kind: item.kind, material: item.material_code ?? null } : null;
};

/**
 * What the chart draws for a tooth's existing work — its own entries (oldest first) and, 021 US6, the spanning work
 * placed on another tooth that covers this one (`covering`, from `coveringWorkOf`).
 */
export const workOf = (tooth: Pick<Tooth, 'status' | 'procedures'>, covering: readonly ToothWorkItem[] = []): ToothWork => {
  const own = tooth.procedures ?? [];
  const spans = [...own.filter((p) => SPANNING.has(p.kind)), ...covering.filter((p) => SPANNING.has(p.kind) && !own.some((o) => o.id === p.id))];
  if (own.length === 0 && spans.length === 0) return NONE;
  const present = (kind: DentalProcedureKind) => own.some((p) => p.kind === kind) || spans.some((p) => p.kind === kind);
  const all = [...own, ...spans.filter((p) => !own.includes(p))];
  const denture = dentureOf(spans);
  const bar = spans.some((p) => p.kind === 'bar_attachment');

  // On a missing tooth only a pontic or the prosthesis spanning the gap is drawn; earlier work stays in the history (spec edge case).
  if (tooth.status === 'missing') {
    const pontic = own.some((p) => p.kind === 'bridge_pontic');
    const kinds = DENTAL_PROCEDURE_KINDS.filter((kind) => (kind === 'bridge_pontic' && pontic) || (SPANNING.has(kind) && spans.some((p) => p.kind === kind)));
    return {
      ...NONE, ring: pontic, pontic, bridge: pontic, denture, bar, kinds, materials: materialsOf(all, kinds),
      ringMaterial: pontic ? (latest(own.filter((p) => p.kind === 'bridge_pontic'))?.material_code ?? null) : null,
    };
  }

  const fills = own.filter((p) => FILL.has(p.kind));
  const fill: ToothWork['fill'] =
    fills.length === 0 ? null : fills.some((p) => p.surfaces.length === 0) ? 'whole' : new Set(fills.flatMap((p) => p.surfaces as ToothSurface[]));
  const fillMaterial = new Map<ToothSurface | 'whole', DentalMaterial>();
  for (const item of fills) {
    for (const surface of item.surfaces.length > 0 ? (item.surfaces as ToothSurface[]) : (['whole'] as const)) {
      if (item.material_code) fillMaterial.set(surface, item.material_code);
      else fillMaterial.delete(surface);
    }
  }

  const endoItem = latest(own.filter((p) => ENDO_STATE[p.kind]));
  const endo = endoItem ? ENDO_STATE[endoItem.kind]! : null;
  const superseded = new Set<DentalProcedureKind>(endo === 'complete' ? ['endo_dressing', 'root_filling_incomplete'] : endo === 'incomplete' ? ['endo_dressing'] : []);
  const kinds = DENTAL_PROCEDURE_KINDS.filter((kind) => present(kind) && !superseded.has(kind));
  const crowned = own.some((p) => CROWNED.has(p.kind));

  return {
    fill,
    fillMaterial,
    ring: own.some((p) => RING.has(p.kind)),
    ringMaterial: latest(own.filter((p) => RING_MATERIAL.has(p.kind)))?.material_code ?? null,
    veneer: present('veneer'),
    pulp: endo === 'complete',
    pontic: present('bridge_pontic'),
    bridge: own.some((p) => BRIDGE.has(p.kind)),
    canal: endo === 'complete',
    post: present('post_core'),
    implant: present('implant'),
    endo,
    prep: present('crown_preparation') && !crowned,
    apicoectomy: present('apicoectomy'),
    abutment: present('healing_abutment'),
    locator: present('locator_attachment'),
    bar,
    denture,
    pin: own.some((p) => p.kind === 'filling' && p.parapulpal_pin),
    generic: !all.some((p) => BASIC_DRAWN.has(p.kind)),
    genericAdvanced: !all.some((p) => DRAWN.has(p.kind)),
    kinds,
    materials: materialsOf(all, kinds),
  };
};

/**
 * 021 US6 (MVP v1.16 §10): spanning work — dentures, overdentures, bars — sits on the lowest tooth it covers; this
 * hands each other covered tooth (by stored number) the entries covering it, for `workOf`.
 */
export const coveringWorkOf = (teeth: readonly Pick<Tooth, 'tooth_number' | 'procedures'>[]): Map<number, ToothWorkItem[]> => {
  const byTooth = new Map<number, ToothWorkItem[]>();
  for (const tooth of teeth) {
    for (const item of tooth.procedures ?? []) {
      if (!SPANNING.has(item.kind)) continue;
      for (const n of item.covered_teeth ?? []) if (n !== tooth.tooth_number) byTooth.set(n, [...(byTooth.get(n) ?? []), item]);
    }
  }
  return byTooth;
};

/** Legend keys of the 021 US6 work drawings a chart shows. */
export type WorkMark = 'prep' | 'endo_partial' | 'apicoectomy' | 'abutment' | 'locator' | 'bar' | 'denture';

/** The work marks and materials a chart draws (legend), existing work only. */
export const workLegendOf = (teeth: readonly Pick<Tooth, 'tooth_number' | 'status' | 'procedures'>[]) => {
  const covering = coveringWorkOf(teeth);
  const marks = new Set<WorkMark>();
  const materials = new Set<DentalMaterial>();
  for (const tooth of teeth) {
    const work = workOf(tooth, covering.get(tooth.tooth_number));
    if (work.prep) marks.add('prep');
    if (work.endo === 'incomplete' || work.endo === 'dressing') marks.add('endo_partial');
    if (work.apicoectomy) marks.add('apicoectomy');
    if (work.abutment) marks.add('abutment');
    if (work.locator) marks.add('locator');
    if (work.bar) marks.add('bar');
    if (work.denture) marks.add('denture');
    for (const list of Object.values(work.materials)) for (const material of list ?? []) materials.add(material);
  }
  return { marks, materials };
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

/** 021 US6: neighbouring teeth under the same kind of spanning work — the denture band and the bar run across them. */
export const spanConnectors = <T extends Pick<Tooth, 'id' | 'tooth_number' | 'fdi' | 'dentition' | 'status' | 'procedures'>>(
  teeth: readonly T[],
  covering: ReadonlyMap<number, ToothWorkItem[]>,
): { denture: [T, T][]; bar: [T, T][] } => ({
  denture: connectorPairs(teeth, (tooth) => workOf(tooth, covering.get(tooth.tooth_number)).denture !== null),
  bar: connectorPairs(teeth, (tooth) => workOf(tooth, covering.get(tooth.tooth_number)).bar),
});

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

/** 021 US6: planned endodontics draws the canal like a planned root canal; the other new kinds (planned items carry no
 * covered teeth) are planned markers. */
const PLANNED_PULP = new Set<DentalProcedureKind>(['root_canal', 'post_core', 'endo_dressing', 'root_filling_incomplete']);
const PLANNED_SHAPED = new Set<DentalProcedureKind>([...FILL, ...RING, ...PLANNED_PULP, 'veneer', 'extraction']);
const hasNoShape = (kind: DentalProcedureKind | null): boolean => kind === null || !PLANNED_SHAPED.has(kind);

export const plannedWorkOf = (tooth: { status: Tooth['status']; planned?: readonly Pick<PlannedToothItem, 'dental_kind' | 'surfaces'>[] }): PlannedWork => {
  const items = tooth.planned ?? [];
  if (items.length === 0) return NO_PLANNED_WORK;
  const present = (kind: DentalProcedureKind) => items.some((i) => i.dental_kind === kind);
  const kinds = DENTAL_PROCEDURE_KINDS.filter(present);

  // On a missing tooth only a planned implant (ring) or pontic (silhouette + ring) is drawn; a planned prosthesis
  // spanning the gap is a marker.
  if (tooth.status === 'missing') {
    const pontic = present('bridge_pontic');
    const ring = pontic || present('implant');
    const spanning = items.some((i) => i.dental_kind && SPANNING.has(i.dental_kind));
    return {
      ...NO_PLANNED_WORK, ring, pontic, bridge: pontic, implant: present('implant'), marker: spanning,
      kinds: kinds.filter((k) => k === 'implant' || k === 'bridge_pontic' || SPANNING.has(k)),
    };
  }

  const fills = items.filter((i) => i.dental_kind && FILL.has(i.dental_kind));
  const fill: PlannedWork['fill'] =
    fills.length === 0 ? null : fills.some((i) => i.surfaces.length === 0) ? 'whole' : new Set(fills.flatMap((i) => i.surfaces as ToothSurface[]));

  return {
    fill,
    ring: items.some((i) => i.dental_kind && RING.has(i.dental_kind)),
    veneer: present('veneer'),
    pulp: items.some((i) => i.dental_kind && PLANNED_PULP.has(i.dental_kind)),
    pontic: present('bridge_pontic'),
    bridge: items.some((i) => i.dental_kind && BRIDGE.has(i.dental_kind)),
    canal: items.some((i) => i.dental_kind && PLANNED_PULP.has(i.dental_kind)),
    post: present('post_core'),
    implant: present('implant'),
    extraction: present('extraction'),
    marker: items.some((i) => hasNoShape(i.dental_kind)),
    kinds,
  };
};
