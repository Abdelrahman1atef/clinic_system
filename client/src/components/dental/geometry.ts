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

/** Legend keys of the detail drawn on a chart; the lesion shapes are root-level (Advanced only). 021 US6 adds the
 * failed restorations and the missing-tooth detail. */
export type DetailMark =
  | 'caries_depth' | 'secondary_caries' | 'under_crown' | 'lesion_granuloma' | 'lesion_cyst' | 'lesion_abscess'
  | 'leakage' | 'filling_defect' | 'open_contact' | 'fresh_socket' | 'closed_gap';

/** Which detail marks a chart draws — open conditions of teeth that are not missing, as the chart draws them, and the
 * detail of missing teeth. */
export const detailMarksOf = (teeth: readonly Pick<Tooth, 'status' | 'conditions' | 'missing_detail'>[]): Set<DetailMark> => {
  const marks = new Set<DetailMark>();
  for (const tooth of teeth) {
    if (tooth.status === 'missing') {
      if (tooth.missing_detail) marks.add(tooth.missing_detail);
      continue;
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
export type RegionFilter = 'upper' | 'lower' | 'ur' | 'ul' | 'll' | 'lr' | 'anterior' | 'posterior';
export const REGION_FILTERS: readonly RegionFilter[] = ['upper', 'lower', 'ur', 'ul', 'll', 'lr', 'anterior', 'posterior'];

/** Whether an FDI-coded tooth lies in a region: quadrant 1 UR, 2 UL, 3 LL, 4 LR (deciduous folded);
 * anterior = incisors and canines (positions 1–3), posterior = premolars and molars (4+). */
export const inRegion = (fdi: number, filter: RegionFilter): boolean => {
  const { quadrant, slot } = placementOf(fdi);
  switch (filter) {
    case 'upper': return quadrant === 1 || quadrant === 2;
    case 'lower': return quadrant === 3 || quadrant === 4;
    case 'ur': return quadrant === 1;
    case 'ul': return quadrant === 2;
    case 'll': return quadrant === 3;
    case 'lr': return quadrant === 4;
    case 'anterior': return slot <= 3;
    case 'posterior': return slot >= 4;
  }
};

/** Ids of the non-missing teeth matching every active filter; no filter selects nothing. */
export const selectRegion = (
  teeth: readonly { id: string; fdi: number; status: string }[],
  filters: ReadonlySet<RegionFilter>,
): string[] => {
  if (filters.size === 0) return [];
  return teeth
    .filter((tooth) => tooth.status !== 'missing' && [...filters].every((f) => inRegion(tooth.fdi, f)))
    .map((tooth) => tooth.id);
};
