/**
 * 033 (LANDING §5 S3, §15; MVP v1.28 G29): the explorer's anatomy — original vector art made for this project (a
 * front-facing, gender-neutral figure drawn from a simple proportion grid; no stock, atlas or traced artwork). The
 * outline is generated from the right half of the profile, mirrored, and smoothed (Catmull-Rom → cubic Bézier); the
 * regions are simple shapes placed on it. Three depths: the body, the head (a viewBox zoom on the same drawing, where
 * the small head details become visible and clickable) and the mouth (the dental arch, its own drawing).
 * The figure is never mirrored in Arabic: the patient's left (heart side) is on the viewer's right.
 */
export type Point = readonly [number, number];
export type Box = readonly [x: number, y: number, w: number, h: number];

export type Shape =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'path'; d: string };

export type Depth = 'body' | 'head' | 'mouth';

export interface Anchor {
  key: string;
  depth: Depth;
  shapes: Shape[];
  /** Where the label card points to (drawing units). */
  focus: Point;
  /** The view a click zooms to; omitted = stay at this depth. */
  zoomTo?: Depth;
}

export const VIEWS: Record<Exclude<Depth, 'mouth'>, Box> = {
  body: [0, 0, 400, 800],
  head: [120, 20, 160, 160],
};

/** The mouth depth is its own drawing (the arch). */
export const ARCH_VIEW: Box = [0, 0, 400, 320];

// ---- outline ---------------------------------------------------------------------------------------------------------

/** The right half of the figure, from the top of the head round the right side and back up the inner leg. */
const RIGHT_HALF: Point[] = [
  [200, 34], [228, 42], [244, 70], [246, 100], [238, 128], [222, 146], // head and jaw
  [216, 154], [217, 170], // neck
  [242, 178], [270, 186], [287, 200], // shoulder
  [293, 226], [297, 262], [301, 302], [305, 342], [309, 382], [313, 422], [316, 458], // outer arm to the wrist
  [319, 478], [316, 500], [306, 509], [298, 497], // hand
  [295, 468], [289, 428], [284, 388], [280, 348], [276, 300], [272, 254], // inner arm
  [265, 240], // armpit
  [262, 290], [256, 340], [253, 382], [258, 420], [264, 452], // flank to the hip
  [262, 502], [259, 562], [256, 622], [253, 682], [251, 732], [253, 760], // outer leg to the ankle
  [263, 772], [259, 785], [233, 787], [227, 776], // foot
  [229, 742], [227, 682], [223, 622], [217, 562], [210, 512], [204, 480], // inner leg
];

const mirror = ([x, y]: Point): Point => [400 - x, y];

/** Closed Catmull-Rom spline through the points as one cubic Bézier path. */
export const smoothClosed = (points: readonly Point[], tension = 0.5): string => {
  const n = points.length;
  const at = (i: number) => points[(i + n) % n];
  const round = (v: number) => Math.round(v * 10) / 10;
  let d = `M${round(at(0)[0])} ${round(at(0)[1])}`;
  for (let i = 0; i < n; i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1: Point = [p1[0] + ((p2[0] - p0[0]) * tension) / 3, p1[1] + ((p2[1] - p0[1]) * tension) / 3];
    const c2: Point = [p2[0] - ((p3[0] - p1[0]) * tension) / 3, p2[1] - ((p3[1] - p1[1]) * tension) / 3];
    d += `C${round(c1[0])} ${round(c1[1])} ${round(c2[0])} ${round(c2[1])} ${round(p2[0])} ${round(p2[1])}`;
  }
  return `${d}Z`;
};

/** The whole outline: the right half, the crotch, then the left half mirrored in reverse. */
export const OUTLINE_POINTS: Point[] = [...RIGHT_HALF, [200, 470], ...RIGHT_HALF.slice(1).reverse().map(mirror)];
export const OUTLINE = smoothClosed(OUTLINE_POINTS);

/** A gentle highlight down the centre line (front layer, purely decorative). */
export const CENTRE_LINE = 'M200 176 C198 240 202 320 200 400';

// ---- regions ---------------------------------------------------------------------------------------------------------

const heart = (cx: number, cy: number, s: number): string =>
  `M${cx} ${cy + 10 * s}C${cx - 16 * s} ${cy - 2 * s} ${cx - 14 * s} ${cy - 16 * s} ${cx - 4 * s} ${cy - 14 * s}` +
  `C${cx} ${cy - 13 * s} ${cx} ${cy - 10 * s} ${cx} ${cy - 9 * s}C${cx} ${cy - 10 * s} ${cx} ${cy - 13 * s} ${cx + 4 * s} ${cy - 14 * s}` +
  `C${cx + 14 * s} ${cy - 16 * s} ${cx + 16 * s} ${cy - 2 * s} ${cx} ${cy + 10 * s}Z`;

const lung = (cx: number, side: 1 | -1): string =>
  `M${cx} 212C${cx + side * 26} 214 ${cx + side * 34} 252 ${cx + side * 30} 292C${cx + side * 18} 300 ${cx + side * 4} 296 ${cx} 288Z`;

export const ANCHORS: Anchor[] = [
  // Body depth
  { key: 'head', depth: 'body', shapes: [{ kind: 'ellipse', cx: 200, cy: 92, rx: 48, ry: 60 }], focus: [246, 70], zoomTo: 'head' },
  { key: 'brain', depth: 'body', shapes: [{ kind: 'ellipse', cx: 200, cy: 70, rx: 34, ry: 26 }], focus: [232, 56] },
  { key: 'chest', depth: 'body', shapes: [{ kind: 'path', d: heart(214, 252, 1.1) }], focus: [236, 244] },
  { key: 'lungs', depth: 'body', shapes: [{ kind: 'path', d: lung(190, -1) }, { kind: 'path', d: lung(210, 1) }], focus: [242, 270] },
  { key: 'abdomen', depth: 'body', shapes: [{ kind: 'ellipse', cx: 200, cy: 346, rx: 46, ry: 40 }], focus: [246, 346] },
  { key: 'kidneys', depth: 'body', shapes: [{ kind: 'ellipse', cx: 176, cy: 330, rx: 9, ry: 14 }, { kind: 'ellipse', cx: 224, cy: 330, rx: 9, ry: 14 }], focus: [234, 330] },
  { key: 'pelvis', depth: 'body', shapes: [{ kind: 'ellipse', cx: 200, cy: 424, rx: 52, ry: 24 }], focus: [252, 424] },
  {
    key: 'joints',
    depth: 'body',
    shapes: [
      { kind: 'ellipse', cx: 176, cy: 606, rx: 12, ry: 12 }, { kind: 'ellipse', cx: 224, cy: 606, rx: 12, ry: 12 },
      { kind: 'ellipse', cx: 104, cy: 330, rx: 9, ry: 9 }, { kind: 'ellipse', cx: 296, cy: 330, rx: 9, ry: 9 },
      { kind: 'ellipse', cx: 120, cy: 196, rx: 11, ry: 11 }, { kind: 'ellipse', cx: 280, cy: 196, rx: 11, ry: 11 },
    ],
    focus: [236, 606],
  },
  // Head depth (visible and clickable once zoomed in)
  { key: 'eyes', depth: 'head', shapes: [{ kind: 'ellipse', cx: 183, cy: 90, rx: 9, ry: 4.5 }, { kind: 'ellipse', cx: 217, cy: 90, rx: 9, ry: 4.5 }], focus: [226, 86] },
  { key: 'ent', depth: 'head', shapes: [{ kind: 'ellipse', cx: 153, cy: 98, rx: 6, ry: 12 }, { kind: 'ellipse', cx: 247, cy: 98, rx: 6, ry: 12 }, { kind: 'ellipse', cx: 200, cy: 104, rx: 5, ry: 7 }], focus: [252, 96] },
  { key: 'face', depth: 'head', shapes: [{ kind: 'ellipse', cx: 200, cy: 100, rx: 36, ry: 42 }], focus: [236, 112] },
  { key: 'mouth', depth: 'head', shapes: [{ kind: 'ellipse', cx: 200, cy: 124, rx: 13, ry: 6 }], focus: [214, 126], zoomTo: 'mouth' },
];

/** Anchors drawn as overlays or chips rather than shapes. */
export const SKIN_ANCHOR = 'skin';
export const WHOLE_ANCHOR = 'whole';

// ---- the dental arch (mouth depth) -----------------------------------------------------------------------------------

export interface ArchTooth {
  /** 1..32, Universal numbering (1 = upper right third molar, viewer's left). */
  n: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Rotation in degrees so the tooth faces the arch centre. */
  angle: number;
}

/** Tooth widths from the midline to the back (incisor → third molar), in drawing units. */
const WIDTHS = [15, 13, 15, 14, 14, 20, 20, 18];

/** Walks a parabola x = a·t, y = y0 ± b·t² from the midline, placing each tooth by its width along the curve. */
const archHalf = (upper: boolean): ArchTooth[] => {
  const teeth: ArchTooth[] = [];
  const [a, b, y0] = upper ? [150, 92, 46] : [140, 86, 274];
  const sign = upper ? 1 : -1;
  const point = (t: number): Point => [a * t, y0 + sign * b * t * t];
  // Advance t until the straight distance from the previous centre equals half of both widths plus a 3-unit gap.
  const advance = (t: number, distance: number) => {
    let next = t;
    const [x0, yStart] = point(t);
    while (Math.hypot(point(next)[0] - x0, point(next)[1] - yStart) < distance) next += 0.001;
    return next;
  };
  let t = advance(0, WIDTHS[0] / 2 + 1);
  for (let i = 0; i < 8; i += 1) {
    const w = WIDTHS[i];
    const [x, y] = point(t);
    const angle = (Math.atan2(sign * 2 * b * t, a) * 180) / Math.PI;
    teeth.push({ n: 0, cx: x, cy: y, w, h: i < 3 ? 22 : i < 5 ? 20 : 24, angle });
    if (i < 7) t = advance(t, w / 2 + WIDTHS[i + 1] / 2 + 3);
  }
  return teeth;
};

/** The 32 teeth around the arch, numbered Universal (upper 1–16 viewer's left → right, lower 17–32 right → left). */
export const archTeeth = (): ArchTooth[] => {
  const upper = archHalf(true);
  const lower = archHalf(false);
  const cx = 200;
  const place = (half: ArchTooth[], side: 1 | -1): ArchTooth[] =>
    half.map((tooth) => ({ ...tooth, cx: cx + side * tooth.cx, angle: side * tooth.angle }));
  // Viewer's left is the patient's right.
  const upperRight = place(upper, -1).reverse(); // 1..8 from the back to the midline
  const upperLeft = place(upper, 1); // 9..16
  const lowerLeft = place(lower, 1).reverse(); // 17..24 from the back to the midline
  const lowerRight = place(lower, -1); // 25..32
  return [...upperRight, ...upperLeft, ...lowerLeft, ...lowerRight].map((tooth, i) => ({ ...tooth, n: i + 1 }));
};

export const toothPath = (tooth: ArchTooth): string => {
  const { cx, cy, w, h } = tooth;
  const r = Math.min(w, h) * 0.42;
  const x = cx - w / 2;
  const y = cy - h / 2;
  return `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
};

/** Open Catmull-Rom spline through the points (end points repeated). */
export const smoothOpen = (points: readonly Point[], tension = 0.5): string => {
  const n = points.length;
  const at = (i: number) => points[Math.max(0, Math.min(n - 1, i))];
  const round = (v: number) => Math.round(v * 10) / 10;
  let d = `M${round(at(0)[0])} ${round(at(0)[1])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1: Point = [p1[0] + ((p2[0] - p0[0]) * tension) / 3, p1[1] + ((p2[1] - p0[1]) * tension) / 3];
    const c2: Point = [p2[0] - ((p3[0] - p1[0]) * tension) / 3, p2[1] - ((p3[1] - p1[1]) * tension) / 3];
    d += `C${round(c1[0])} ${round(c1[1])} ${round(c2[0])} ${round(c2[1])} ${round(p2[0])} ${round(p2[1])}`;
  }
  return d;
};

/** Pushes points away from the arch centre by `by` units (gums sit just outside the teeth, the jaw further out). */
const outward = (points: readonly Point[], centre: Point, by: number): Point[] =>
  points.map(([x, y]) => {
    const dx = x - centre[0];
    const dy = y - centre[1];
    const len = Math.hypot(dx, dy) || 1;
    return [x + (dx / len) * by, y + (dy / len) * by];
  });

/** The gum bands (anchor `gums`) and the jaw line (anchor `jaw`), following the placed teeth. */
export const archOutlines = (teeth: ArchTooth[] = archTeeth()) => {
  const centres = (from: number, to: number): Point[] => teeth.filter((t) => t.n >= from && t.n <= to).map((t) => [t.cx, t.cy]);
  const upper = centres(1, 16);
  const lower = centres(17, 32);
  return {
    gumsUpper: smoothOpen(outward(upper, [200, 190], 4)),
    gumsLower: smoothOpen(outward(lower, [200, 130], 4)),
    jaw: smoothOpen(outward(lower, [200, 130], 30)),
  };
};
