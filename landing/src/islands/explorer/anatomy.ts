/**
 * 033 (LANDING §5 S3, §15; MVP v1.28 G29): the explorer's anatomy — original vector art made for this project (a
 * front-facing, gender-neutral figure drawn from a simple proportion grid; no stock, atlas or traced artwork). The
 * outline is generated from the right half of the profile, mirrored, and smoothed (Catmull-Rom → cubic Bézier). Three
 * depths: the body, the head (a viewBox zoom on the same drawing, where the small head details become visible and
 * clickable) and the mouth (the dental arch, its own drawing).
 * 036 (MVP v1.32 G33; research R1, R5, R6): the body is layered — the outline (skin), a simplified skeleton and the
 * organs, which are the body regions' shapes. Human Atlas is the visual reference only; every point here was written
 * for this project. Small organs carry a transparent hit target at least as large as their 033 shape.
 * The figure is never mirrored in Arabic: the patient's left (heart side) is on the viewer's right.
 */
export type Point = readonly [number, number];
export type Box = readonly [x: number, y: number, w: number, h: number];

/** 036: the organs drawn on the body (styling, motion and tests). */
export type OrganPart = 'brain' | 'heart' | 'lung' | 'liver' | 'stomach' | 'intestines' | 'kidney' | 'bladder' | 'joint';

export type Shape = ({ kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number } | { kind: 'path'; d: string }) & {
  /** 036: the organ this shape draws; none = a plain target (the head, the head-depth regions). */
  part?: OrganPart;
  /** 036: a transparent pointer target drawn above the figure. */
  hit?: boolean;
};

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

// ---- curves ----------------------------------------------------------------------------------------------------------

const r1 = (v: number) => Math.round(v * 10) / 10;
const mirror = ([x, y]: Point): Point => [400 - x, y];
const loop = <T>(count: number, at: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => at(i));

/** Closed Catmull-Rom spline through the points as one cubic Bézier path. */
export const smoothClosed = (points: readonly Point[], tension = 0.5): string => {
  const n = points.length;
  const at = (i: number) => points[(i + n) % n];
  let d = `M${r1(at(0)[0])} ${r1(at(0)[1])}`;
  for (let i = 0; i < n; i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1: Point = [p1[0] + ((p2[0] - p0[0]) * tension) / 3, p1[1] + ((p2[1] - p0[1]) * tension) / 3];
    const c2: Point = [p2[0] - ((p3[0] - p1[0]) * tension) / 3, p2[1] - ((p3[1] - p1[1]) * tension) / 3];
    d += `C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return `${d}Z`;
};

/** Open Catmull-Rom spline through the points (end points repeated). */
export const smoothOpen = (points: readonly Point[], tension = 0.5): string => {
  const n = points.length;
  const at = (i: number) => points[Math.max(0, Math.min(n - 1, i))];
  let d = `M${r1(at(0)[0])} ${r1(at(0)[1])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1: Point = [p1[0] + ((p2[0] - p0[0]) * tension) / 3, p1[1] + ((p2[1] - p0[1]) * tension) / 3];
    const c2: Point = [p2[0] - ((p3[0] - p1[0]) * tension) / 3, p2[1] - ((p3[1] - p1[1]) * tension) / 3];
    d += `C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d;
};

/** A right half from the centre line round to the centre line again, closed with its mirror image. */
const symmetric = (half: readonly Point[]): string => smoothClosed([...half, ...half.slice(1, -1).reverse().map(mirror)]);
/** An ellipse as a smooth path (eight points). */
const ring = (cx: number, cy: number, rx: number, ry: number): string =>
  smoothClosed(loop(8, (i) => [cx + rx * Math.cos((i * Math.PI) / 4), cy + ry * Math.sin((i * Math.PI) / 4)]));
const line = ([x1, y1]: Point, [x2, y2]: Point): string => `M${r1(x1)} ${r1(y1)}L${r1(x2)} ${r1(y2)}`;

/** Box of a shape from its own numbers — paths use only absolute coordinate pairs (jsdom has no getBBox). */
export const bboxOf = (shape: Shape): Box => {
  if (shape.kind === 'ellipse') return [shape.cx - shape.rx, shape.cy - shape.ry, shape.rx * 2, shape.ry * 2];
  const n = (shape.d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const xs = n.filter((_, i) => i % 2 === 0);
  const ys = n.filter((_, i) => i % 2 === 1);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
};

// ---- outline (skin) --------------------------------------------------------------------------------------------------

/** The right half of the figure, from the top of the head round the right side and back up the inner leg. */
const RIGHT_HALF: Point[] = [
  [200, 34], [228, 42], [244, 70], [246, 100], [238, 128], [222, 146], // head and jaw (033 — the head depth sits on it)
  [214, 158], [215, 172], // neck
  [238, 180], [264, 186], [282, 196], [294, 214], // trapezius and shoulder
  [298, 244], [301, 278], [305, 312], [309, 344], [313, 380], [318, 416], [322, 448], // outer arm to the wrist
  [327, 470], [326, 496], [318, 514], [308, 512], [303, 494], [301, 470], // hand
  [297, 446], [291, 412], [285, 378], [280, 344], [277, 310], [274, 278], [270, 252], // inner arm
  [262, 238], // armpit
  [262, 270], [258, 306], [252, 340], [256, 378], [264, 414], [268, 448], // chest, waist and hip
  [266, 500], [261, 556], [256, 606], [252, 660], [249, 712], [250, 756], // outer leg to the ankle
  [262, 770], [260, 784], [234, 788], [226, 778], // foot
  [228, 744], [226, 690], [222, 632], [217, 576], [211, 520], [205, 484], // inner leg
];

/** The whole outline: the right half, the crotch, then the left half mirrored in reverse. */
export const OUTLINE_POINTS: Point[] = [...RIGHT_HALF, [200, 470], ...RIGHT_HALF.slice(1).reverse().map(mirror)];
export const OUTLINE = smoothClosed(OUTLINE_POINTS);

/** A gentle highlight down the centre line (front layer, purely decorative). */
export const CENTRE_LINE = 'M200 176 C198 240 202 320 200 400';

// ---- skeleton (decorative) -------------------------------------------------------------------------------------------

export interface Bone {
  d: string;
  /** Stroke width in drawing units. */
  w: number;
}

/** x on one side of the centre line: s = 1 the viewer's right, -1 the viewer's left. */
const X = (s: 1 | -1, dx: number) => r1(200 + s * dx);
const bothSides = (make: (s: 1 | -1) => Bone[]): Bone[] => [...make(-1), ...make(1)];

const SKULL = symmetric([[200, 38], [226, 44], [241, 66], [243, 94], [236, 114], [226, 124], [216, 136], [200, 140]]);
const JAW = smoothOpen([[172, 118], [175, 132], [186, 142], [200, 145], [214, 142], [225, 132], [228, 118]]);
const PELVIS = symmetric([[200, 404], [216, 398], [236, 390], [252, 396], [258, 412], [252, 428], [240, 436], [232, 452], [218, 462], [200, 462]]);

export const SKELETON: Bone[] = [
  { d: SKULL, w: 2 },
  { d: JAW, w: 2 },
  { d: 'M200 100L194 114L206 114Z', w: 1.5 },
  // 7 neck, 12 chest and 5 lower-back vertebrae
  ...loop(24, (i): Bone => {
    const y = r1(158 + i * 10.6);
    const half = i < 7 ? 4 : i < 19 ? 5 : 7;
    return { d: line([200 - half, y], [200 + half, y]), w: 6 };
  }),
  { d: 'M195 202L205 202L206 270L200 292L194 270Z', w: 2 }, // sternum
  { d: PELVIS, w: 2 },
  { d: ring(200, 430, 26, 16), w: 1.5 },
  { d: 'M190 404L210 404L204 434L196 434Z', w: 1.5 }, // sacrum
  ...bothSides((s) => [
    { d: ring(X(s, 16), 92, 9, 7), w: 1.5 }, // eye socket
    { d: smoothOpen([[X(s, 6), 188], [X(s, 26), 182], [X(s, 50), 186], [X(s, 70), 194]]), w: 3 }, // clavicle
    // ten ribs, widest at the middle of the chest
    ...loop(10, (i): Bone => {
      const y = r1(206 + i * 9.4);
      const w = 34 + 16 * Math.sin((Math.PI * (i + 1)) / 12);
      return { d: `M${X(s, 8)} ${y}C${X(s, w * 0.55)} ${r1(y - 9)} ${X(s, w)} ${r1(y - 4)} ${X(s, w + 3)} ${r1(y + 16)}`, w: 2 };
    }),
    { d: ring(X(s, 14), 450, 6, 5), w: 1.2 }, // obturator opening
    { d: line([X(s, 72), 206], [X(s, 95), 330]), w: 6 }, // humerus
    { d: line([X(s, 98), 346], [X(s, 118), 446]), w: 4 }, // radius
    { d: line([X(s, 91), 348], [X(s, 109), 450]), w: 4 }, // ulna
    { d: line([X(s, 36), 448], [X(s, 40), 596]), w: 7 }, // femur
    { d: line([X(s, 40), 620], [X(s, 38), 748]), w: 6 }, // tibia
    { d: line([X(s, 48), 624], [X(s, 47), 744]), w: 3 }, // fibula
    ...[[106, 506], [112, 510], [118, 511], [123, 505], [103, 486]].map(([dx, y]): Bone => ({ d: line([X(s, 116), 462], [X(s, dx), y]), w: 2 })), // hand
    ...[[26, 782], [34, 785], [42, 786], [50, 785], [58, 781]].map(([dx, y]): Bone => ({ d: line([X(s, 40), 758], [X(s, dx), y]), w: 2 })), // foot
  ]),
];

// ---- organs ----------------------------------------------------------------------------------------------------------

const organ = (part: OrganPart, d: string): Shape => ({ kind: 'path', d, part });
const hit = (cx: number, cy: number, rx: number, ry = rx): Shape => ({ kind: 'ellipse', cx, cy, rx, ry, hit: true });
const joint = (cx: number, cy: number, r: number): Shape => ({ kind: 'ellipse', cx, cy, rx: r, ry: r, part: 'joint' });

/** A folded brain: an ellipse whose radius ripples five times round. */
const BRAIN = smoothClosed(
  loop(20, (i): Point => {
    const a = (i / 20) * Math.PI * 2;
    const k = 1 + 0.035 * Math.cos(a * 5);
    return [200 + 37 * k * Math.cos(a), 66 + 23 * k * Math.sin(a)];
  })
);
/** The right lung (viewer's left); the left lung mirrors it with a notch for the heart. */
const LUNG_RIGHT: Point[] = [[184, 204], [170, 214], [158, 236], [152, 264], [151, 290], [158, 302], [174, 304], [190, 296], [195, 270], [194, 240], [190, 216]];
const LUNG_LEFT: Point[] = [[216, 204], [230, 214], [242, 236], [248, 264], [249, 290], [242, 302], [228, 305], [216, 298], [224, 280], [214, 262], [206, 240], [210, 216]];
const HEART = smoothClosed([[198, 244], [212, 236], [228, 240], [237, 254], [238, 270], [232, 284], [220, 295], [206, 290], [196, 278], [192, 262]]);
const LIVER = smoothClosed([[152, 304], [168, 296], [192, 296], [214, 300], [232, 306], [238, 314], [226, 322], [204, 330], [184, 342], [166, 350], [154, 342], [150, 324]]);
const STOMACH = smoothClosed([[220, 306], [234, 300], [244, 306], [248, 322], [246, 340], [236, 352], [222, 356], [208, 352], [206, 342], [218, 340], [230, 334], [235, 322], [228, 314]]);
const INTESTINES = smoothClosed([[164, 356], [184, 350], [200, 354], [216, 350], [236, 356], [244, 372], [242, 392], [232, 406], [214, 412], [200, 410], [186, 412], [168, 406], [158, 392], [156, 372]]);
/** A kidney bean; s = 1 for the one on the viewer's left (its dent faces the centre line). */
const kidney = (cx: number, cy: number, s: 1 | -1): string =>
  smoothClosed([[cx, cy - 16], [cx - s * 9, cy - 12], [cx - s * 11, cy], [cx - s * 9, cy + 12], [cx, cy + 16], [cx + s * 7, cy + 10], [cx + s * 4, cy], [cx + s * 7, cy - 10]]);
const BLADDER = smoothClosed([[200, 426], [214, 430], [220, 442], [214, 454], [200, 458], [186, 454], [180, 442], [186, 430]]);

/** Decorative lines on the organs (folds, vessels, fissures); they light with their anchor and take no pointer. */
export const ORGAN_DETAILS: { anchor: string; d: string }[] = [
  { anchor: 'brain', d: 'M200 45C197 58 203 74 200 88' },
  { anchor: 'brain', d: smoothOpen([[172, 60], [182, 54], [188, 64], [178, 72], [186, 80]]) },
  { anchor: 'brain', d: smoothOpen([[228, 60], [218, 54], [212, 64], [222, 72], [214, 80]]) },
  { anchor: 'lungs', d: smoothOpen([[156, 292], [172, 270], [190, 238]]) },
  { anchor: 'lungs', d: smoothOpen([[244, 290], [230, 268], [212, 236]]) },
  { anchor: 'chest', d: 'M206 238C204 222 212 214 222 216C230 218 231 228 228 236' },
  { anchor: 'chest', d: 'M198 244L197 222' },
  { anchor: 'abdomen', d: smoothOpen([[172, 404], [162, 390], [162, 368], [176, 358], [200, 361], [224, 358], [238, 368], [238, 390], [228, 404]]) },
  { anchor: 'abdomen', d: smoothOpen(loop(5, (i) => i).flatMap((i): Point[] => (i % 2 ? [[224, 368 + i * 8.5], [178, 368 + i * 8.5]] : [[178, 368 + i * 8.5], [224, 368 + i * 8.5]]))) },
  { anchor: 'kidneys', d: 'M186 344C190 376 192 404 194 428' },
  { anchor: 'kidneys', d: 'M214 338C210 372 208 404 206 428' },
];

// ---- regions ---------------------------------------------------------------------------------------------------------

export const ANCHORS: Anchor[] = [
  // Body depth — drawn in this order (the heart over the lungs, the kidneys over the abdomen); hit targets last.
  { key: 'head', depth: 'body', shapes: [hit(200, 92, 48, 60)], focus: [246, 70], zoomTo: 'head' },
  { key: 'brain', depth: 'body', shapes: [organ('brain', BRAIN), hit(200, 70, 34, 26)], focus: [232, 56] },
  { key: 'lungs', depth: 'body', shapes: [organ('lung', smoothClosed(LUNG_RIGHT)), organ('lung', smoothClosed(LUNG_LEFT))], focus: [248, 262] },
  { key: 'chest', depth: 'body', shapes: [organ('heart', HEART)], focus: [238, 262] },
  { key: 'abdomen', depth: 'body', shapes: [organ('liver', LIVER), organ('stomach', STOMACH), organ('intestines', INTESTINES)], focus: [250, 330] },
  { key: 'kidneys', depth: 'body', shapes: [organ('kidney', kidney(178, 336, 1)), organ('kidney', kidney(222, 330, -1)), hit(178, 336, 10, 16), hit(222, 330, 10, 16)], focus: [233, 330] },
  { key: 'pelvis', depth: 'body', shapes: [organ('bladder', BLADDER), hit(200, 438, 52, 24)], focus: [220, 442] },
  {
    key: 'joints',
    depth: 'body',
    shapes: [
      joint(128, 200, 7), joint(272, 200, 7), joint(105, 340, 6), joint(295, 340, 6), joint(162, 608, 8), joint(238, 608, 8),
      hit(128, 198, 12), hit(272, 198, 12), hit(105, 340, 11), hit(295, 340, 11), hit(162, 608, 13), hit(238, 608, 13),
    ],
    focus: [251, 608],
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
