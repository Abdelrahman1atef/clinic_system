import type { ToothSurface } from '../teeth';
import type { SideArt } from './toothSideShapes';

/** Surface zones of the Advanced chart (016 research R6, R7). */

/** Side of the top-view cross. */
export const CROSS_SIZE = 28;
const HALF = CROSS_SIZE / 2;
const INNER = 5;

const poly = (...points: [number, number][]) => points.map(([x, y]) => `${x},${y}`).join(' ');

/**
 * The five-surface top view in the quadrant-1 frame, centred on the origin: B on the side-view side (up), L on
 * the occlusal-plane side (down), M toward the midline (+x), D away from it (-x), and the centre square O — or I
 * on front teeth. The tooth's quadrant flips mirror it.
 */
export const crossZones = (front: boolean): Partial<Record<ToothSurface, string>> => ({
  B: poly([-HALF, -HALF], [HALF, -HALF], [INNER, -INNER], [-INNER, -INNER]),
  L: poly([-HALF, HALF], [HALF, HALF], [INNER, INNER], [-INNER, INNER]),
  M: poly([HALF, -HALF], [HALF, HALF], [INNER, INNER], [INNER, -INNER]),
  D: poly([-HALF, -HALF], [-HALF, HALF], [-INNER, INNER], [-INNER, -INNER]),
  [front ? 'I' : 'O']: poly([-INNER, -INNER], [INNER, -INNER], [INNER, INNER], [-INNER, INNER]),
});

/** Fraction of the crown height (from the tip) that is the O / I band. */
const OCCLUSAL_BAND = 0.2;

/**
 * The crown of a side view split into surfaces, in the template's own frame: the mesial and distal thirds (M, D),
 * the middle third above the tip band (B) and the tip band itself (O, or I on front teeth). L is not visible from
 * the cheek side, so it appears on the top view only. Drawn clipped to the tooth outline.
 */
export const sideZones = (art: SideArt, front: boolean): Partial<Record<ToothSurface, string>> => {
  const { width, cejY, tipY, mesialSign } = art;
  const band = (tipY - cejY) * OCCLUSAL_BAND;
  const split = tipY - band;
  const third = width / 3;
  const mesialLeft = mesialSign === 1 ? 2 * third : 0;
  const distalLeft = mesialSign === 1 ? 0 : 2 * third;
  const rect = (x: number, y0: number, x1: number, y1: number) => poly([x, y0], [x1, y0], [x1, y1], [x, y1]);
  return {
    M: rect(mesialLeft, cejY, mesialLeft + third, split),
    D: rect(distalLeft, cejY, distalLeft + third, split),
    B: rect(third, cejY, 2 * third, split),
    [front ? 'I' : 'O']: rect(0, split, width, tipY + 2),
  };
};
