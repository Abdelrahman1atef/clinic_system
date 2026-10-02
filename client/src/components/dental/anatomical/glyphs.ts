import type { SideArt } from './toothSideShapes';

/**
 * 021 US5 (MVP v1.16 *drawing additions*, research R16): the hand-drawn detail glyphs of the Advanced style, in a side
 * view's own frame (apex up, crown down). They are placed from the 016 artwork's measurements only — nothing here is
 * copied artwork: the lesion shape sits over the drawing's root tips, the crown-margin band below its neck line, and
 * (US6) the apicoectomy cut and the partly filled canal from the drawing's apex and canal extents.
 */

const round = (n: number) => Math.round(n * 10) / 10;

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/**
 * The box around an SVG path, read from its commands (absolute and relative). Curves are bounded by their end and
 * control points — the reflected control point of `S`/`T` included — which always contain the curve.
 */
export const pathBounds = (d: string): Bounds => {
  const tokens = d.match(TOKEN) ?? [];
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (px: number, py: number) => {
    if (Number.isFinite(px) && Number.isFinite(py)) {
      xs.push(px);
      ys.push(py);
    }
  };
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let control: { x: number; y: number } | null = null;
  const num = () => parseFloat(tokens[i++]);
  const reflected = () => (control ? { x: 2 * x - control.x, y: 2 * y - control.y } : { x, y });

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M':
        x = ox + num();
        y = oy + num();
        [startX, startY] = [x, y];
        add(x, y);
        control = null;
        cmd = rel ? 'l' : 'L'; // further pairs are line-tos
        break;
      case 'L':
        x = ox + num();
        y = oy + num();
        add(x, y);
        control = null;
        break;
      case 'H':
        x = ox + num();
        add(x, y);
        control = null;
        break;
      case 'V':
        y = oy + num();
        add(x, y);
        control = null;
        break;
      case 'C': {
        const [x1, y1, x2, y2] = [ox + num(), oy + num(), ox + num(), oy + num()];
        x = ox + num();
        y = oy + num();
        add(x1, y1);
        add(x2, y2);
        add(x, y);
        control = { x: x2, y: y2 };
        break;
      }
      case 'S': {
        const first = reflected();
        const [x2, y2] = [ox + num(), oy + num()];
        x = ox + num();
        y = oy + num();
        add(first.x, first.y);
        add(x2, y2);
        add(x, y);
        control = { x: x2, y: y2 };
        break;
      }
      case 'Q': {
        const [x1, y1] = [ox + num(), oy + num()];
        x = ox + num();
        y = oy + num();
        add(x1, y1);
        add(x, y);
        control = { x: x1, y: y1 };
        break;
      }
      case 'T': {
        const first = reflected();
        x = ox + num();
        y = oy + num();
        add(first.x, first.y);
        add(x, y);
        control = first;
        break;
      }
      case 'A':
        i += 5; // radii, rotation and flags
        x = ox + num();
        y = oy + num();
        add(x, y);
        control = null;
        break;
      case 'Z':
        [x, y] = [startX, startY];
        control = null;
        cmd = ''; // a stray number after Z is skipped below
        break;
      default:
        i += 1;
    }
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
};

export interface Ellipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/** The ellipse a periapical lesion type is drawn in: centred over the drawing's root tips (its lesion area), a bit inside it. */
export const lesionEllipse = (paths: readonly string[]): Ellipse => {
  const boxes = paths.map(pathBounds);
  const minX = Math.min(...boxes.map((b) => b.minX));
  const maxX = Math.max(...boxes.map((b) => b.maxX));
  const minY = Math.min(...boxes.map((b) => b.minY));
  const maxY = Math.max(...boxes.map((b) => b.maxY));
  return { cx: round((minX + maxX) / 2), cy: round((minY + maxY) / 2), rx: round(((maxX - minX) / 2) * 0.8), ry: round(((maxY - minY) / 2) * 0.8) };
};

/** An abscess: a filled burst of `spikes` points around the lesion ellipse (outer and inner points alternate, from 3 o'clock). */
export const burstPoints = ({ cx, cy, rx, ry }: Ellipse, spikes = 8): string =>
  Array.from({ length: spikes * 2 }, (_, k) => {
    const angle = (Math.PI * k) / spikes;
    const scale = k % 2 === 0 ? 1 : 0.55;
    return `${round(cx + Math.cos(angle) * rx * scale)},${round(cy + Math.sin(angle) * ry * scale)}`;
  }).join(' ');

const boundsOf = (paths: readonly string[]): Bounds => {
  const boxes = paths.map(pathBounds);
  return {
    minX: Math.min(...boxes.map((b) => b.minX)),
    minY: Math.min(...boxes.map((b) => b.minY)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    maxY: Math.max(...boxes.map((b) => b.maxY)),
  };
};

const cutCache = new WeakMap<object, { top: number; y: number }>();

/**
 * 021 US6 (MVP v1.16 *drawing additions*): an apicoectomy cuts the root tip off — the top fifth of the root, measured
 * from the drawing's apex (the outline's highest point) to its neck line. `top` is where the cover starts, `y` the cut.
 */
export const apicoectomyCut = (art: Pick<SideArt, 'outline' | 'cejY'>): { top: number; y: number } => {
  let cut = cutCache.get(art);
  if (!cut) {
    const apex = pathBounds(art.outline).minY;
    cut = { top: round(apex - 2), y: round(apex + (art.cejY - apex) * 0.2) };
    cutCache.set(art, cut);
  }
  return cut;
};

/** 021 US6: ids of the hatch a medicated dressing is drawn with and of each drawing's crown-side canal half (both in the
 * chart's `<defs>`, like the per-template clip paths). */
export const hatchIdFor = (uid: string) => `${uid}-hatch`;
export const canalHalfIdFor = (uid: string, template: string, primary: boolean) => `${uid}-${template}-${primary ? 'm' : 'p'}-canal-half`;

/** 021 US6 (FR-044): the crown-side half of the canal — the region a partly filled canal (incomplete root filling,
 * medicated dressing) is drawn in; null for a drawing without a canal. */
export const canalHalf = (art: Pick<SideArt, 'canal' | 'cejY'>): { x: number; y: number; width: number; height: number } | null => {
  if (!art.canal || art.canal.length === 0) return null;
  const b = boundsOf(art.canal);
  const mid = round((b.minY + b.maxY) / 2);
  return { x: round(b.minX - 2), y: mid, width: round(b.maxX - b.minX + 4), height: round(Math.max(b.maxY, art.cejY) - mid + 4) };
};

// ---- 021 US7: the implant fixture's surroundings ----------------------------------------------------------------

const fixtureCache = new WeakMap<object, Bounds | null>();

/** The fixture of an implant drawing — the parts of its implant layer on the root side of the neck line; null without one. */
const fixtureBounds = (art: Pick<SideArt, 'implant' | 'cejY'>): Bounds | null => {
  if (fixtureCache.has(art)) return fixtureCache.get(art)!;
  const boxes = (art.implant ?? []).map(pathBounds).filter((b) => (b.minY + b.maxY) / 2 < art.cejY);
  const bounds = boxes.length
    ? { minX: Math.min(...boxes.map((b) => b.minX)), minY: Math.min(...boxes.map((b) => b.minY)), maxX: Math.max(...boxes.map((b) => b.maxX)), maxY: Math.max(...boxes.map((b) => b.maxY)) }
    : null;
  fixtureCache.set(art, bounds);
  return bounds;
};

/** How much of the fixture's length peri-implantitis has lost, from the neck toward the apex, by its severity. */
export const BONE_LOSS_SHARE = { mild: 0.25, moderate: 0.45, severe: 0.7 } as const;

const pointsOf = (list: [number, number][]) => list.map(([x, y]) => `${round(x)},${round(y)}`).join(' ');

/**
 * 021 US7 (MVP v1.16 *drawing additions*, FR-045): the bone lost around an implant — a crater on each side of the fixture,
 * open at the neck line and narrowing down the fixture to a floor `depth` below it (apex up: `floorY` < `cejY`).
 * Measured from the drawing's implant layer; null for a drawing without one.
 */
export const implantBoneLoss = (art: Pick<SideArt, 'implant' | 'cejY'>, severity: keyof typeof BONE_LOSS_SHARE) => {
  const fixture = fixtureBounds(art);
  if (!fixture) return null;
  const depth = round((art.cejY - fixture.minY) * BONE_LOSS_SHARE[severity]);
  const floorY = round(art.cejY - depth);
  const spread = Math.max(3, depth * 0.35);
  return {
    depth,
    floorY,
    apexY: round(fixture.minY),
    left: pointsOf([[fixture.minX - spread, art.cejY], [fixture.minX, art.cejY], [fixture.minX, floorY]]),
    right: pointsOf([[fixture.maxX + spread, art.cejY], [fixture.maxX, art.cejY], [fixture.maxX, floorY]]),
  };
};

/** Peri-implant mucositis: the gum around the fixture's neck — a cuff on each side, across the neck line. */
export const implantGumCuffs = (art: Pick<SideArt, 'implant' | 'cejY'>) => {
  const fixture = fixtureBounds(art);
  if (!fixture) return [];
  const width = 5;
  return [fixture.minX - width, fixture.maxX].map((x) => ({ x: round(x), y: round(art.cejY - 4), width, height: 9 }));
};

/** Caries under a crown: a band at the crown margin, just below the neck line (drawn clipped to the tooth outline). */
export const crownMarginBand = (art: Pick<SideArt, 'width' | 'cejY' | 'tipY'>) => ({
  x: 0,
  y: art.cejY,
  width: art.width,
  height: round((art.tipY - art.cejY) * 0.18),
});
