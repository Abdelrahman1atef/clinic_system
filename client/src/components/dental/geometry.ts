import type { ToothCondition } from '../../api/dental';
import { TEETH, type ToothSurface } from './teeth';
import { CROWNS, type CrownShape, type Point } from './toothShapes';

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
