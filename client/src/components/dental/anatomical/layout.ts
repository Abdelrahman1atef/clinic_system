import type { Tooth } from '../../../api/dental';
import { CHART_BANDS, bandOf, columnOf, readingOrderOf, type ChartBand } from '../teeth';
import { placementOf } from '../geometry';
import { SIDE_TEMPLATES, SIDE_TEMPLATE_OF, type SideTemplateKey } from './toothSideShapes';

/** Pure layout of the Advanced chart (016 research R4–R5): 16 columns, up to four bands, no React. */
export const COL_W = 44;
export const SIDE_H = 92;
export const CROSS_H = 34;
export const LABEL_H = 18;
export const BAND_GAP = 4;
export const MIDLINE_GAP = 22;
export const PAD_X = 10;
export const PAD_Y = 6;

export type Band = ChartBand;
export { columnOf, readingOrderOf };

/** A quadrant-1 drawing mirrored into its quadrant: 2 flips x, 3 flips both, 4 flips y. Deciduous 5–8 fold onto 1–4. */
const TRANSFORMS: Record<number, string | undefined> = {
  1: undefined,
  2: 'scale(-1, 1)',
  3: 'scale(-1, -1)',
  4: 'scale(1, -1)',
};
export const quadrantTransformFor = (quadrant: number): string | undefined => TRANSFORMS[quadrant];

/** The same flips as numbers — used to place the cross zones and to reason about mesial sides in tests. */
export const SIGNS: Record<number, { sx: 1 | -1; sy: 1 | -1 }> = {
  1: { sx: 1, sy: 1 },
  2: { sx: -1, sy: 1 },
  3: { sx: -1, sy: -1 },
  4: { sx: 1, sy: -1 },
};

export interface PlacedTooth {
  tooth: Tooth;
  column: number;
  band: Band;
  /** 1–4, deciduous folded. */
  quadrant: number;
  template: SideTemplateKey;
  /** A deciduous tooth drawn from the template's milk-tooth art (otherwise the scaled permanent art). */
  primaryArt: boolean;
  /** Centre x of the column. */
  x: number;
  /** y of the occlusal plane (where the crown tips sit). */
  occlusalY: number;
  /** Centre y of the top-view cross. */
  crossY: number;
  /** y of the tooth label. */
  labelY: number;
  /** y of the root end of the side row (where the documents glyph sits). */
  rootEndY: number;
  upper: boolean;
}

export interface ChartLayout {
  placed: PlacedTooth[];
  bands: Band[];
  columns: [number, number];
  width: number;
  height: number;
  midlineY: number;
}

const isUpper = (band: Band) => band.startsWith('upper');
const BAND_H = LABEL_H + SIDE_H + CROSS_H;

/** Places the teeth of a chart. A band is present only when a tooth belongs to it; a chart with no permanent teeth
 * crops to columns 3–12. `placed` is in reading order (also the tab order). */
export function layoutChart(teeth: readonly Tooth[]): ChartLayout {
  const bands = CHART_BANDS.filter((band) => teeth.some((tooth) => bandOf(tooth) === band));
  const hasPermanent = bands.some((band) => band.endsWith('permanent'));
  const columns: [number, number] = hasPermanent ? [0, 15] : [3, 12];

  const uppers = bands.filter(isUpper);
  const lowers = bands.filter((band) => !isUpper(band));
  const bandTop = new Map<Band, number>();
  let y = PAD_Y;
  for (const band of uppers) {
    bandTop.set(band, y);
    y += BAND_H + BAND_GAP;
  }
  const both = uppers.length > 0 && lowers.length > 0;
  const midlineY = y - BAND_GAP + (both ? MIDLINE_GAP / 2 : 0);
  if (both) y += MIDLINE_GAP - BAND_GAP;
  for (const band of lowers) {
    bandTop.set(band, y);
    y += BAND_H + BAND_GAP;
  }
  const height = y - BAND_GAP + PAD_Y;
  const width = (columns[1] - columns[0] + 1) * COL_W + PAD_X * 2;

  const placed: PlacedTooth[] = readingOrderOf(teeth).flatMap((tooth) => {
    const template = SIDE_TEMPLATE_OF[tooth.fdi];
    const band = bandOf(tooth);
    const top = bandTop.get(band);
    if (!template || top === undefined) return [];
    const column = columnOf(tooth.fdi);
    const upper = isUpper(band);
    const { quadrant } = placementOf(tooth.fdi);
    const occlusalY = upper ? top + LABEL_H + SIDE_H : top + CROSS_H;
    return [
      {
        tooth,
        column,
        band,
        quadrant,
        template,
        primaryArt: band.endsWith('deciduous') && Boolean(SIDE_TEMPLATES[template].primary),
        x: PAD_X + (column - columns[0]) * COL_W + COL_W / 2,
        occlusalY,
        crossY: upper ? occlusalY + CROSS_H / 2 : top + CROSS_H / 2,
        labelY: upper ? top + LABEL_H / 2 : occlusalY + SIDE_H + LABEL_H / 2,
        rootEndY: upper ? occlusalY - SIDE_H : occlusalY + SIDE_H,
        upper,
      },
    ];
  });

  return { placed, bands, columns, width, height, midlineY };
}
