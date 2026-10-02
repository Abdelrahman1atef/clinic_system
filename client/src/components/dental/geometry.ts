import type { Tooth, ToothCondition } from '../../api/dental';
import { TEETH, type ToothSurface } from './teeth';
import { CROWNS, type CrownShape, type Point } from './toothShapes';
import { depthStep } from './rules';

/** Geometry and condition rules shared by the odontogram and the surface picker (research R13/R14). */

export type Severity = 'active' | 'monitoring';
const RANK: Record<Severity, number> = { active: 2, monitoring: 1 };

/** Most severe open (active/monitoring) condition covering a surface; an empty surface list means the whole tooth. */
export const severityForSurface = (conditions: readonly ToothCondition[], surface: ToothSurface): Severity | null => {
  let best: Severity | null = null;
  for (const c of conditions) {
    if (c.status === 'treated') continue;
    if (c.surfaces.length > 0 && !c.surfaces.includes(surface)) continue;
    const severity = c.status as Severity;
    if (!best || RANK[severity] > RANK[best]) best = severity;
  }
  return best;
};

export const toothSeverity = (conditions: readonly ToothCondition[]): Severity | null =>
  conditions.reduce<Severity | null>((best, c) => {
    if (c.status === 'treated') return best;
    const severity = c.status as Severity;
    return !best || RANK[severity] > RANK[best] ? severity : best;
  }, null);

// ---- 021 US5: condition detail drawn in both styles (MVP v1.16 *drawing additions*) ------------------------------

/** The caries fill gets stronger with depth: the fill-strength class of each step (rules.ts `depthStep`). */
export const DEPTH_FILL: Record<1 | 2 | 3, string> = { 1: 'opacity-35', 2: 'opacity-60', 3: 'opacity-90' };

const openCaries = (conditions: readonly ToothCondition[]) => conditions.filter((c) => c.condition === 'caries' && c.status !== 'treated');
const worse = (a: Severity | undefined, b: Severity): Severity => (a && RANK[a] >= RANK[b] ? a : b);

/** The deepest recorded step (1–3) of the open caries covering a surface; 0 = no depth recorded. */
export const depthForSurface = (conditions: readonly ToothCondition[], surface: ToothSurface): 0 | 1 | 2 | 3 =>
  openCaries(conditions).reduce<0 | 1 | 2 | 3>((deepest, c) => {
    if (c.surfaces.length > 0 && !c.surfaces.includes(surface)) return deepest;
    const step = depthStep(c.surface_details?.[surface]);
    return step > deepest ? step : deepest;
  }, 0);

/** Where secondary caries rings go — each surface of an open secondary caries (`whole` for a whole-tooth one), worst severity first. */
export const secondaryRings = (conditions: readonly ToothCondition[]): { surface: ToothSurface | 'whole'; severity: Severity }[] => {
  const rings = new Map<ToothSurface | 'whole', Severity>();
  for (const c of openCaries(conditions).filter((x) => x.secondary)) {
    for (const surface of c.surfaces.length > 0 ? (c.surfaces as ToothSurface[]) : (['whole'] as const)) rings.set(surface, worse(rings.get(surface), c.status as Severity));
  }
  return [...rings.entries()].map(([surface, severity]) => ({ surface, severity }));
};

/** The worst severity of the open caries under a crown, or null — drawn as a band at the crown margin. */
export const underCrownSeverity = (conditions: readonly ToothCondition[]): Severity | null =>
  openCaries(conditions)
    .filter((c) => c.under_crown)
    .reduce<Severity | null>((best, c) => worse(best ?? undefined, c.status as Severity), null);

/** 021 US6 (MVP v1.16 *drawing additions*): where a tooth's failed restorations are drawn — crown-margin leakage at the
 * margin, a filling defect's broken edge on its surfaces, an open contact's gap on M or D — open conditions only,
 * worst severity per place. */
export interface FailedRestorations {
  leakage: Severity | null;
  defects: { surface: ToothSurface | 'whole'; severity: Severity }[];
  contacts: { surface: 'M' | 'D'; severity: Severity }[];
}

export const failedRestorationsOf = (conditions: readonly ToothCondition[]): FailedRestorations => {
  let leakage: Severity | null = null;
  const defects = new Map<ToothSurface | 'whole', Severity>();
  const contacts = new Map<'M' | 'D', Severity>();
  for (const c of conditions) {
    if (c.status === 'treated') continue;
    const severity = c.status as Severity;
    if (c.condition === 'crown_margin_leakage') leakage = worse(leakage ?? undefined, severity);
    if (c.condition === 'filling_defect') {
      for (const surface of c.surfaces.length > 0 ? (c.surfaces as ToothSurface[]) : (['whole'] as const)) defects.set(surface, worse(defects.get(surface), severity));
    }
    if (c.condition === 'open_contact') {
      for (const surface of c.surfaces) if (surface === 'M' || surface === 'D') contacts.set(surface, worse(contacts.get(surface), severity));
    }
  }
  return {
    leakage,
    defects: [...defects.entries()].map(([surface, severity]) => ({ surface, severity })),
    contacts: [...contacts.entries()].map(([surface, severity]) => ({ surface, severity })),
  };
};

// ---- 021 US7: implants, mobility, orthodontics (MVP v1.16 *drawing additions*) ---------------------------------------

/** The mobility mark next to a tooth's label: its latest value 1–3 (0, none or a missing tooth draw no mark). */
export const mobilityMarkOf = (tooth: Pick<Tooth, 'status' | 'mobility_latest'>): 1 | 2 | 3 | null => {
  const value = tooth.status === 'missing' ? null : tooth.mobility_latest?.value;
  return value === 1 || value === 2 || value === 3 ? value : null;
};

const DISEASE_RANK: Record<ToothCondition['severity'], number> = { mild: 1, moderate: 2, severe: 3 };

/** Peri-implant disease around a fixture (open conditions): mucositis tints the gum; peri-implantitis loses bone by its
 * worst severity (rule 16). Each carries the worst status, for the colour. */
export interface PeriImplant {
  mucositis: Severity | null;
  implantitis: { severity: ToothCondition['severity']; status: Severity } | null;
}

export const periImplantOf = (conditions: readonly ToothCondition[]): PeriImplant => {
  const open = conditions.filter((c) => c.status !== 'treated');
  const mucositis = open.filter((c) => c.condition === 'peri_implant_mucositis').reduce<Severity | null>((acc, c) => worse(acc ?? undefined, c.status as Severity), null);
  const implantitis = open
    .filter((c) => c.condition === 'peri_implantitis')
    .reduce<PeriImplant['implantitis']>(
      (acc, c) => ({
        severity: !acc || DISEASE_RANK[c.severity] > DISEASE_RANK[acc.severity] ? c.severity : acc.severity,
        status: worse(acc?.status, c.status as Severity),
      }),
      null,
    );
  return { mucositis, implantitis };
};

/** Legend keys of the orthodontic layer (MVP v1.16 §10 rule 18). */
export type OrthoMark = 'ortho_bracket' | 'ortho_band' | 'ortho_drift' | 'ortho_vertical' | 'ortho_rotated';
export const ORTHO_MARKS: readonly OrthoMark[] = ['ortho_bracket', 'ortho_band', 'ortho_drift', 'ortho_vertical', 'ortho_rotated'];

type OrthoFields = Pick<Tooth, 'status' | 'ortho_appliance' | 'ortho_drift' | 'ortho_vertical' | 'ortho_rotated'>;

/** The orthodontic marks a tooth draws on the ortho layer — none on a missing tooth. */
export const orthoMarksOfTooth = (tooth: OrthoFields): OrthoMark[] => {
  if (tooth.status === 'missing') return [];
  const marks: OrthoMark[] = [];
  if (tooth.ortho_appliance) marks.push(tooth.ortho_appliance === 'band' ? 'ortho_band' : 'ortho_bracket');
  if (tooth.ortho_drift) marks.push('ortho_drift');
  if (tooth.ortho_vertical) marks.push('ortho_vertical');
  if (tooth.ortho_rotated) marks.push('ortho_rotated');
  return marks;
};

/** Which orthodontic marks a chart draws (the legend lists only these). */
export const orthoMarksOf = (teeth: readonly OrthoFields[]): Set<OrthoMark> => new Set(teeth.flatMap(orthoMarksOfTooth));

/** An arrow head: a triangle whose tip is at (x, y), pointing along (dx, dy), `size` long. */
export const arrowHead = (x: number, y: number, dx: number, dy: number, size: number): string => {
  const length = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / length, dy / length];
  const [bx, by] = [x - ux * size, y - uy * size];
  const half = size * 0.6;
  return [[x, y], [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]].map(([px, py]) => `${round(px)},${round(py)}`).join(' ');
};

/** A rotation mark: three quarters of a circle of radius `r` around (cx, cy), clockwise from 3 o'clock, with its head at 12. */
export const rotationArc = (cx: number, cy: number, r: number, head: number) => ({
  d: `M ${round(cx + r)} ${round(cy)} A ${round(r)} ${round(r)} 0 1 1 ${round(cx)} ${round(cy - r)}`,
  head: arrowHead(cx + head * 0.8, cy - r, 1, 0, head),
});

/** Legend keys of the detail drawn on a chart; the lesion shapes are root-level (Advanced only). 021 US6 adds the
 * failed restorations and the missing-tooth detail; US7 the mobility mark and peri-implant disease. */
export type DetailMark =
  | 'caries_depth' | 'secondary_caries' | 'under_crown' | 'lesion_granuloma' | 'lesion_cyst' | 'lesion_abscess'
  | 'leakage' | 'filling_defect' | 'open_contact' | 'fresh_socket' | 'closed_gap' | 'mobility' | 'gum_tint' | 'bone_loss';

/** Which detail marks a chart draws — open conditions of teeth that are not missing, as the chart draws them, and the
 * detail of missing teeth. */
export const detailMarksOf = (teeth: readonly Pick<Tooth, 'status' | 'conditions' | 'missing_detail' | 'mobility_latest'>[]): Set<DetailMark> => {
  const marks = new Set<DetailMark>();
  for (const tooth of teeth) {
    if (tooth.status === 'missing') {
      if (tooth.missing_detail) marks.add(tooth.missing_detail);
      continue;
    }
    if (mobilityMarkOf(tooth)) marks.add('mobility');
    if (tooth.status === 'implant') {
      const disease = periImplantOf(tooth.conditions);
      if (disease.mucositis) marks.add('gum_tint');
      if (disease.implantitis) marks.add('bone_loss');
    }
    for (const c of tooth.conditions) {
      if (c.status === 'treated') continue;
      if (c.condition === 'caries' && Object.values(c.surface_details ?? {}).some((entry) => depthStep(entry) > 0)) marks.add('caries_depth');
      if (c.condition === 'caries' && c.secondary) marks.add('secondary_caries');
      if (c.condition === 'caries' && c.under_crown) marks.add('under_crown');
      if (c.condition === 'periapical_lesion' && c.lesion_type) marks.add(`lesion_${c.lesion_type}`);
      if (c.condition === 'crown_margin_leakage') marks.add('leakage');
      if (c.condition === 'filling_defect') marks.add('filling_defect');
      if (c.condition === 'open_contact' && c.surfaces.some((s) => s === 'M' || s === 'D')) marks.add('open_contact');
    }
  }
  return marks;
};

/** Stored numbers carry their FDI code: quadrant 1–4 (deciduous 5–8 map onto 1–4) and slot 1–8 from the midline. */
export const placementOf = (fdi: number) => {
  const q = Math.floor(fdi / 10);
  return { quadrant: q > 4 ? q - 4 : q, slot: fdi % 10 };
};

export const round = (n: number) => Math.round(n * 10) / 10;

/** A point in the crown's own frame: `along` toward the midline (mesial), `out` toward the cheek (buccal). */
export const pointOn = (crown: CrownShape, along: number, out: number): Point => ({
  x: round(crown.center.x + crown.mesial.x * along + crown.outward.x * out),
  y: round(crown.center.y + crown.mesial.y * along + crown.outward.y * out),
});

/** Surface zones in the crown's own frame (B outward, L inward, M toward the midline, D away, O/I centre),
 * clipped to the crown outline when drawn so they read as regions of the tooth. */
export const zonesFor = (crown: CrownShape): Record<ToothSurface, string> => {
  const r = crown.radius;
  const k = r * 0.4;
  const at = (along: number, out: number) => {
    const p = pointOn(crown, along, out);
    return `${p.x},${p.y}`;
  };
  const centre = [at(-k, -k), at(k, -k), at(k, k), at(-k, k)].join(' ');
  return {
    B: [at(-r, r), at(r, r), at(k, k), at(-k, k)].join(' '),
    L: [at(-r, -r), at(r, -r), at(k, -k), at(-k, -k)].join(' '),
    M: [at(r, -r), at(r, r), at(k, k), at(k, -k)].join(' '),
    D: [at(-r, -r), at(-r, r), at(-k, k), at(-k, -k)].join(' '),
    O: centre,
    I: centre,
  };
};

export const ZONES = new Map(CROWNS.map((crown) => [crown.slot, zonesFor(crown)]));
export const CROWN_BY_SLOT = new Map(CROWNS.map((crown) => [crown.slot, crown]));

/** The crown drawn for a stored tooth number, its quadrant, and whether that quadrant is a horizontal
 * mirror of quadrant 1 (2 and 3 — the patient's left, where mesial points to the viewer's left). */
export const crownForToothNumber = (toothNumber: number) => {
  const info = TEETH.get(toothNumber);
  if (!info) return null;
  const { quadrant, slot } = placementOf(info.fdi);
  const crown = CROWN_BY_SLOT.get(slot);
  if (!crown) return null;
  return { crown, quadrant, mirrored: quadrant === 2 || quadrant === 3 };
};

/** Quick-select regions (FR-028, research R21). */
export type AreaFilter = 'upper' | 'lower' | 'ur' | 'ul' | 'll' | 'lr' | 'anterior' | 'posterior';
export const REGION_FILTERS: readonly AreaFilter[] = ['upper', 'lower', 'ur', 'ul', 'll', 'lr', 'anterior', 'posterior'];

/** 021 US8 (FR-051, MVP v1.16 §10 rule 22): quick selection by status, and by group of teeth. */
export type StatusFilter = 'implants' | 'missing' | 'primary' | 'permanent';
export const STATUS_FILTERS: readonly StatusFilter[] = ['implants', 'missing', 'primary', 'permanent'];
export type GroupFilter = 'upper_front' | 'lower_front' | 'upper_molars' | 'lower_molars';
export const GROUP_FILTERS: readonly GroupFilter[] = ['upper_front', 'lower_front', 'upper_molars', 'lower_molars'];

/** Any quick-select filter of the chart. */
export type RegionFilter = AreaFilter | StatusFilter | GroupFilter;

/** Whether an FDI-coded tooth lies in a region: quadrant 1 UR, 2 UL, 3 LL, 4 LR (deciduous folded);
 * anterior = incisors and canines (positions 1–3), posterior = premolars and molars (4+). 021 US8: the front six are
 * positions 1–3 of a jaw; the molars positions 6–8 of a permanent tooth and 4–5 of a primary one. */
export const inRegion = (fdi: number, filter: AreaFilter | GroupFilter): boolean => {
  const { quadrant, slot } = placementOf(fdi);
  const upper = quadrant === 1 || quadrant === 2;
  const molar = Math.floor(fdi / 10) > 4 ? slot >= 4 : slot >= 6;
  switch (filter) {
    case 'upper': return upper;
    case 'lower': return !upper;
    case 'ur': return quadrant === 1;
    case 'ul': return quadrant === 2;
    case 'll': return quadrant === 3;
    case 'lr': return quadrant === 4;
    case 'anterior': return slot <= 3;
    case 'posterior': return slot >= 4;
    case 'upper_front': return upper && slot <= 3;
    case 'lower_front': return !upper && slot <= 3;
    case 'upper_molars': return upper && molar;
    case 'lower_molars': return !upper && molar;
  }
};

type FilterableTooth = { id: string; fdi: number; status: string; dentition?: string | null };

const STATUS_FILTER_SET = new Set<string>(STATUS_FILTERS);

const matches = (tooth: FilterableTooth, filter: RegionFilter): boolean => {
  if (!STATUS_FILTER_SET.has(filter)) return inRegion(tooth.fdi, filter as AreaFilter | GroupFilter);
  const deciduous = (tooth.dentition ?? (Math.floor(tooth.fdi / 10) > 4 ? 'deciduous' : 'permanent')) === 'deciduous';
  switch (filter as StatusFilter) {
    case 'implants': return tooth.status === 'implant';
    case 'missing': return tooth.status === 'missing';
    case 'primary': return deciduous;
    case 'permanent': return !deciduous;
  }
};

/** Ids of the teeth matching every active filter; no filter selects nothing. Missing teeth are left out unless the
 * *Missing* filter is one of them (021 US8). */
export const selectRegion = (teeth: readonly FilterableTooth[], filters: ReadonlySet<RegionFilter>): string[] => {
  if (filters.size === 0) return [];
  const withMissing = filters.has('missing');
  return teeth
    .filter((tooth) => (withMissing || tooth.status !== 'missing') && [...filters].every((f) => matches(tooth, f)))
    .map((tooth) => tooth.id);
};

// ---- 021 US8: hidden wisdom teeth and the arch switch (MVP v1.16 §10 rule 22 — display only) -----------------------

/** The third molars (Universal 1, 16, 17, 32). */
export const WISDOM_TEETH: ReadonlySet<number> = new Set([1, 16, 17, 32]);

type RecordFields = Pick<Tooth, 'status' | 'conditions' | 'procedures'> &
  Partial<Pick<Tooth, 'planned' | 'notes' | 'mobility' | 'ortho_appliance' | 'ortho_drift' | 'ortho_vertical' | 'ortho_rotated'>>;

/**
 * Whether a tooth carries a record: any condition (treated ones too), work, planned work, notes, mobility, an
 * orthodontic marker, or a status that is a finding (implant, impacted). Being absent — missing, unerupted or simply
 * present — is not a record, so hiding wisdom teeth hides the usual absent ones.
 */
export const hasRecord = (tooth: RecordFields): boolean =>
  tooth.conditions.length > 0 ||
  tooth.procedures.length > 0 ||
  (tooth.planned?.length ?? 0) > 0 ||
  tooth.status === 'implant' ||
  tooth.status === 'impacted' ||
  !!tooth.notes?.trim() ||
  tooth.mobility != null ||
  orthoMarksOfTooth({ status: 'present', ortho_appliance: tooth.ortho_appliance, ortho_drift: tooth.ortho_drift, ortho_vertical: tooth.ortho_vertical, ortho_rotated: tooth.ortho_rotated }).length > 0;

export type ArchView = 'both' | 'upper' | 'lower';
export const ARCH_VIEWS: readonly ArchView[] = ['upper', 'both', 'lower'];

export interface VisibleTeethOptions {
  /** The `hide_wisdom_teeth` preference. */
  hideWisdom: boolean;
  /** A selected wisdom tooth stays shown. */
  selectedIds?: readonly string[];
  /** The arch switch (FR-050); `both` by default. */
  arch?: ArchView;
}

/** The teeth a chart draws: one arch or both, without the wisdom teeth that carry no record, are not selected and that
 * no spanning work covers (FR-052). */
export const visibleTeeth = <T extends Tooth>(teeth: readonly T[], { hideWisdom, selectedIds = [], arch = 'both' }: VisibleTeethOptions): T[] => {
  const covered = hideWisdom ? new Set(teeth.flatMap((tooth) => tooth.procedures.flatMap((p) => p.covered_teeth ?? []))) : new Set<number>();
  const selected = new Set(selectedIds);
  return teeth.filter((tooth) => {
    if (arch !== 'both' && inRegion(tooth.fdi, arch) === false) return false;
    if (!hideWisdom || !WISDOM_TEETH.has(tooth.tooth_number)) return true;
    return hasRecord(tooth) || selected.has(tooth.id) || covered.has(tooth.tooth_number);
  });
};
