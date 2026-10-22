import { describe, expect, it } from 'vitest';
import { ANCHORS, OUTLINE_POINTS, SKELETON, VIEWS, bboxOf, type Box, type Shape } from '../src/islands/explorer/anatomy';

/**
 * 036 (T003; US1; MVP v1.32 G33; FR-002, FR-003, FR-015): the layered figure's geometry — the organs are the body
 * regions, every organ sits inside the body, the head still frames inside the head view, and no pointer target is
 * smaller than the shape its anchor had in 033.
 */
const union = (boxes: Box[]): Box => {
  const x0 = Math.min(...boxes.map((b) => b[0]));
  const y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2]));
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
};
const anchor = (key: string) => ANCHORS.find((a) => a.key === key)!;
const boxOf = (key: string) => union(anchor(key).shapes.map(bboxOf));
const ellipse = (cx: number, cy: number, rx: number, ry: number): Shape => ({ kind: 'ellipse', cx, cy, rx, ry });

/** 033's shapes, recorded here so the 036 targets can be compared with them (FR-015). */
const SHAPES_033: Record<string, Shape[]> = {
  head: [ellipse(200, 92, 48, 60)],
  brain: [ellipse(200, 70, 34, 26)],
  chest: [{ kind: 'path', d: 'M214 263C196.4 249.8 198.6 234.4 209.6 236.6C214 237.7 214 241 214 242.1C214 241 214 237.7 218.4 236.6C229.4 234.4 231.6 249.8 214 263Z' }],
  lungs: [
    { kind: 'path', d: 'M190 212C164 214 156 252 160 292C172 300 186 296 190 288Z' },
    { kind: 'path', d: 'M210 212C236 214 244 252 240 292C228 300 214 296 210 288Z' },
  ],
  abdomen: [ellipse(200, 346, 46, 40)],
  kidneys: [ellipse(176, 330, 9, 14), ellipse(224, 330, 9, 14)],
  pelvis: [ellipse(200, 424, 52, 24)],
  joints: [ellipse(176, 606, 12, 12), ellipse(224, 606, 12, 12), ellipse(104, 330, 9, 9), ellipse(296, 330, 9, 9), ellipse(120, 196, 11, 11), ellipse(280, 196, 11, 11)],
};

describe('anatomy geometry (036)', () => {
  it("keeps 033's anchors — none added, none removed (the server's BODY_ANCHORS stay valid)", () => {
    expect(ANCHORS.map((a) => a.key).sort()).toEqual(['abdomen', 'brain', 'chest', 'ent', 'eyes', 'face', 'head', 'joints', 'kidneys', 'lungs', 'mouth', 'pelvis'].sort());
  });

  it('draws the organs on their anchors (FR-002)', () => {
    const parts = (key: string) => anchor(key).shapes.flatMap((s) => (s.part ? [s.part] : [])).sort();
    expect(parts('brain')).toEqual(['brain']);
    expect(parts('chest')).toEqual(['heart']);
    expect(parts('lungs')).toEqual(['lung', 'lung']);
    expect(parts('abdomen')).toEqual(['intestines', 'liver', 'stomach']);
    expect(parts('kidneys')).toEqual(['kidney', 'kidney']);
    expect(parts('pelvis')).toEqual(['bladder']);
    expect(parts('joints')).toEqual(Array(6).fill('joint'));
    for (const a of ANCHORS.filter((x) => x.depth === 'body' && x.key !== 'head')) expect(parts(a.key).length).toBeGreaterThan(0);
  });

  it('puts every organ inside the body outline', () => {
    const [ox, oy, ow, oh] = union(OUTLINE_POINTS.map(([x, y]) => [x, y, 0, 0] as Box));
    for (const a of ANCHORS.filter((x) => x.depth === 'body')) {
      for (const shape of a.shapes.filter((s) => s.part)) {
        const [x, y, w, h] = bboxOf(shape);
        expect(x, `${a.key} ${shape.part}`).toBeGreaterThanOrEqual(ox);
        expect(y, `${a.key} ${shape.part}`).toBeGreaterThanOrEqual(oy);
        expect(x + w, `${a.key} ${shape.part}`).toBeLessThanOrEqual(ox + ow);
        expect(y + h, `${a.key} ${shape.part}`).toBeLessThanOrEqual(oy + oh);
      }
    }
  });

  it('never makes a pointer target smaller than in 033 (FR-015)', () => {
    for (const [key, old] of Object.entries(SHAPES_033)) {
      const [, , w, h] = boxOf(key);
      const [, , w0, h0] = union(old.map(bboxOf));
      expect(w, `${key} width`).toBeGreaterThanOrEqual(w0);
      expect(h, `${key} height`).toBeGreaterThanOrEqual(h0);
    }
  });

  it('gives the small organs (kidneys, bladder, joints) a hit target at least as large as their 033 ellipse', () => {
    for (const key of ['kidneys', 'pelvis', 'joints']) {
      const hits = anchor(key).shapes.filter((s): s is Extract<Shape, { kind: 'ellipse' }> => !!s.hit && s.kind === 'ellipse');
      expect(hits.length, key).toBe(SHAPES_033[key].length);
      for (const old of SHAPES_033[key] as Extract<Shape, { kind: 'ellipse' }>[]) {
        const nearest = [...hits].sort((a, b) => Math.hypot(a.cx - old.cx, a.cy - old.cy) - Math.hypot(b.cx - old.cx, b.cy - old.cy))[0];
        expect(nearest.rx, `${key} at ${old.cx},${old.cy}`).toBeGreaterThanOrEqual(old.rx);
        expect(nearest.ry, `${key} at ${old.cx},${old.cy}`).toBeGreaterThanOrEqual(old.ry);
      }
    }
  });

  it('keeps the head inside the head view, so the zoom still frames it (FR-003)', () => {
    const [x, y, w, h] = boxOf('head');
    const [vx, vy, vw, vh] = VIEWS.head;
    expect(x).toBeGreaterThanOrEqual(vx);
    expect(y).toBeGreaterThanOrEqual(vy);
    expect(x + w).toBeLessThanOrEqual(vx + vw);
    expect(y + h).toBeLessThanOrEqual(vy + vh);
  });

  it('draws a skeleton and a body outline symmetric round the centre line', () => {
    expect(SKELETON.length).toBeGreaterThan(20);
    for (const bone of SKELETON) expect(bone.d).toMatch(/^M[\d.\s-]+[CLQ][\d.\sCLQZ-]*$/);
    const key = ([x, y]: readonly [number, number]) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
    const points = new Set(OUTLINE_POINTS.map(key));
    for (const [x, y] of OUTLINE_POINTS) expect(points.has(key([400 - x, y])), `${x},${y}`).toBe(true);
  });

  it('measures shapes without a browser (bboxOf)', () => {
    expect(bboxOf(ellipse(10, 20, 3, 4))).toEqual([7, 16, 6, 8]);
    expect(bboxOf({ kind: 'path', d: 'M0 0C10 -5 20 5 30 0Z' })).toEqual([0, -5, 30, 10]);
  });
});
