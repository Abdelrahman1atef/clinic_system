import type { DermSide, DermView } from '../../api/derm';

/**
 * 038 (MVP v1.34 §27, research R2): the British Association of Dermatologists' body sites — a mirror of the server's
 * `derm.constants.ts` BODY_SITES (views each site is drawn on, whether it takes a side) — and the click shapes of the
 * body map. The drawing is one standing figure per view in a 200 × 460 box; the front view shows the patient's right
 * on the viewer's left, the back view the patient's left on the viewer's left.
 */

export interface BodySite {
  slug: string;
  views: readonly DermView[];
  sided: boolean;
}

const FRONT = ['front'] as const;
const BACK = ['back'] as const;
const BOTH = ['front', 'back'] as const;
const MIDLINE = new Set(['mouth', 'tongue', 'teeth_gingivae', 'umbilicus', 'penis', 'vulva', 'perianal_perineal']);
const site = (slug: string, views: readonly DermView[]): BodySite => ({ slug, views, sided: !MIDLINE.has(slug) });

export const BODY_SITES: readonly BodySite[] = [
  site('scalp', BOTH),
  site('face', FRONT),
  site('forehead_temples', FRONT),
  site('eyelid_periocular', FRONT),
  site('eye', FRONT),
  site('nose', FRONT),
  site('cheek', FRONT),
  site('lips_perioral', FRONT),
  site('mouth', FRONT),
  site('tongue', FRONT),
  site('teeth_gingivae', FRONT),
  site('beard_area', FRONT),
  site('neck', BOTH),
  site('ear', BOTH),
  site('toe', FRONT),
  site('foot_plantar', BACK),
  site('palmoplantar', BOTH),
  site('hand_palmar', FRONT),
  site('finger_thumb', BOTH),
  site('forearm_wrist', BOTH),
  site('arm', BOTH),
  site('leg_ankle', BOTH),
  site('thigh', BOTH),
  site('fingernails', FRONT),
  site('nails_paronychial', BOTH),
  site('toenails', FRONT),
  site('trunk', BOTH),
  site('flexures', BOTH),
  site('genital', FRONT),
  site('penis', FRONT),
  site('vulva', FRONT),
  site('scrotum', FRONT),
  site('perianal_perineal', BACK),
  site('breast_nipple', FRONT),
  site('umbilicus', FRONT),
  site('axilla', FRONT),
];

export const siteOf = (slug: string): BodySite | undefined => BODY_SITES.find((s) => s.slug === slug);

export const VIEW_WIDTH = 200;
export const VIEW_HEIGHT = 460;

/** A clickable area of one site on one view (drawing units). Pairs are mirrored by `mirror()`. */
export interface SiteShape {
  site: string;
  view: DermView;
  kind: 'ellipse' | 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
}

const shape = (site: string, view: DermView, kind: SiteShape['kind'], x: number, y: number, w: number, h: number): SiteShape => ({ site, view, kind, x, y, w, h });
/** The same area on the other side of the figure (x mirrored about the middle). */
const mirror = (s: SiteShape): SiteShape => ({ ...s, x: VIEW_WIDTH - s.x - (s.kind === 'rect' ? s.w : 0) });
const pair = (s: SiteShape): SiteShape[] => [s, mirror(s)];
const limbs = (view: DermView): SiteShape[] => [
  ...pair(shape('arm', view, 'rect', 44, 96, 20, 74)),
  ...pair(shape('forearm_wrist', view, 'rect', 36, 170, 22, 70)),
  ...pair(shape('thigh', view, 'rect', 70, 238, 28, 92)),
  ...pair(shape('leg_ankle', view, 'rect', 72, 330, 24, 88)),
];

/** Drawn in this order — later shapes sit on top of earlier ones (small sites last, so they stay clickable). */
export const SITE_SHAPES: readonly SiteShape[] = [
  // Front
  shape('scalp', 'front', 'ellipse', 100, 18, 24, 12),
  shape('face', 'front', 'ellipse', 100, 48, 22, 26),
  shape('trunk', 'front', 'rect', 66, 92, 68, 140),
  ...limbs('front'),
  ...pair(shape('hand_palmar', 'front', 'rect', 30, 240, 26, 38)),
  ...pair(shape('finger_thumb', 'front', 'rect', 30, 278, 22, 22)),
  ...pair(shape('toe', 'front', 'rect', 70, 430, 28, 12)),
  shape('neck', 'front', 'rect', 89, 76, 22, 16),
  shape('beard_area', 'front', 'ellipse', 100, 68, 16, 7),
  shape('forehead_temples', 'front', 'ellipse', 100, 30, 18, 7),
  ...pair(shape('eyelid_periocular', 'front', 'ellipse', 91, 41, 6, 4)),
  ...pair(shape('cheek', 'front', 'ellipse', 86, 54, 6, 7)),
  ...pair(shape('ear', 'front', 'ellipse', 75, 47, 4, 8)),
  shape('nose', 'front', 'ellipse', 100, 51, 4, 6),
  shape('lips_perioral', 'front', 'ellipse', 100, 62, 8, 3),
  ...pair(shape('breast_nipple', 'front', 'ellipse', 84, 122, 9, 8)),
  ...pair(shape('axilla', 'front', 'ellipse', 68, 104, 5, 7)),
  shape('umbilicus', 'front', 'ellipse', 100, 176, 4, 4),
  ...pair(shape('flexures', 'front', 'ellipse', 82, 232, 8, 5)),
  shape('genital', 'front', 'ellipse', 100, 240, 10, 8),
  ...pair(shape('fingernails', 'front', 'rect', 32, 296, 14, 5)),
  ...pair(shape('toenails', 'front', 'rect', 74, 438, 18, 4)),
  // Back
  shape('scalp', 'back', 'ellipse', 100, 40, 24, 28),
  shape('trunk', 'back', 'rect', 66, 92, 68, 140),
  ...limbs('back'),
  ...pair(shape('palmoplantar', 'back', 'rect', 30, 240, 26, 38)),
  ...pair(shape('finger_thumb', 'back', 'rect', 30, 278, 22, 22)),
  ...pair(shape('foot_plantar', 'back', 'rect', 70, 418, 28, 24)),
  shape('neck', 'back', 'rect', 89, 72, 22, 20),
  ...pair(shape('ear', 'back', 'ellipse', 75, 44, 4, 8)),
  ...pair(shape('flexures', 'back', 'ellipse', 84, 300, 9, 5)),
  shape('perianal_perineal', 'back', 'ellipse', 100, 236, 7, 6),
  ...pair(shape('nails_paronychial', 'back', 'rect', 32, 296, 14, 5)),
];

/** Sites too small to draw on a whole-body outline take the place of the nearest drawn one (research R2). */
const NEAREST_DRAWN: Readonly<Record<string, string>> = {
  eye: 'eyelid_periocular',
  mouth: 'lips_perioral',
  tongue: 'lips_perioral',
  teeth_gingivae: 'lips_perioral',
  penis: 'genital',
  scrotum: 'genital',
  vulva: 'genital',
  // On the front view the palms and the nail folds sit on the hand and finger areas.
  'palmoplantar:front': 'hand_palmar',
  'nails_paronychial:front': 'fingernails',
};

/** The point a keyboard-placed lesion gets: the centre of the site's first shape on that view (fractions of the view). */
export const centreOf = (siteSlug: string, view: DermView, side: DermSide): { pos_x: number; pos_y: number } | null => {
  const drawnAs = NEAREST_DRAWN[`${siteSlug}:${view}`] ?? NEAREST_DRAWN[siteSlug] ?? siteSlug;
  const shapes = SITE_SHAPES.filter((s) => s.site === drawnAs && s.view === view);
  if (shapes.length === 0) return null;
  // Front: the patient's right is on the viewer's left; back: the patient's left is on the viewer's left.
  const wantLeftOfViewer = (view === 'front' && side === 'right') || (view === 'back' && side === 'left');
  const centreX = (s: SiteShape) => (s.kind === 'rect' ? s.x + s.w / 2 : s.x);
  const centreY = (s: SiteShape) => (s.kind === 'rect' ? s.y + s.h / 2 : s.y);
  const chosen = side === 'left' || side === 'right' ? (shapes.find((s) => (centreX(s) < VIEW_WIDTH / 2) === wantLeftOfViewer) ?? shapes[0]) : shapes[0];
  return { pos_x: round(centreX(chosen) / VIEW_WIDTH), pos_y: round(centreY(chosen) / VIEW_HEIGHT) };
};

/** The side of a point on a view — a narrow middle band is the midline. */
export const sideAt = (x: number, view: DermView, sided: boolean): DermSide => {
  if (!sided) return 'none';
  if (Math.abs(x - VIEW_WIDTH / 2) <= 4) return 'midline';
  const leftOfViewer = x < VIEW_WIDTH / 2;
  return view === 'front' ? (leftOfViewer ? 'right' : 'left') : leftOfViewer ? 'left' : 'right';
};

const round = (n: number) => Math.round(n * 1000) / 1000;
