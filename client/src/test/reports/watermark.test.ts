import { describe, expect, it } from 'vitest';
import { PAPER_POINTS, WATERMARK_BOX, WATERMARK_OPACITY, inkOfLogoPixels, watermarkOpacity } from '../../reports/watermark';

/**
 * #535: the watermark's two numbers - how dark a logo is (its ink) and where the mark sits on the page. The rendering itself is proved by the export
 * harness's page images and by the element tree in `ReportDocument.test.tsx`; this file pins the arithmetic those depend on.
 */
const pixel = (r: number, g: number, b: number, a = 255) => [r, g, b, a];

describe('#535 — the watermark opacity follows the logo', () => {
  it('reads a logo\'s ink as its mean darkness, alpha-weighted', () => {
    expect(inkOfLogoPixels([...pixel(0, 0, 0), ...pixel(0, 0, 0)])).toBeCloseTo(1, 5);
    expect(inkOfLogoPixels([...pixel(255, 255, 255), ...pixel(255, 255, 255)])).toBeCloseTo(0, 5);
    // a transparent pixel is not ink: a logo with a transparent background is measured on its own marks
    expect(inkOfLogoPixels([...pixel(0, 0, 0), ...pixel(255, 255, 255, 0)])).toBeCloseTo(1, 5);
    expect(inkOfLogoPixels([...pixel(255, 255, 255, 0)])).toBeNull();
  });

  it('gives a dark logo less opacity than a pale one, inside the band that keeps a page readable', () => {
    const dark = watermarkOpacity(0.9);
    const mid = watermarkOpacity(0.5);
    const pale = watermarkOpacity(0.2);
    expect(dark).toBeLessThan(mid);
    expect(mid).toBeLessThan(pale);
    for (const value of [dark, mid, pale, watermarkOpacity(0), watermarkOpacity(1), watermarkOpacity(null)]) {
      expect(value).toBeGreaterThanOrEqual(WATERMARK_OPACITY.min);
      expect(value).toBeLessThanOrEqual(WATERMARK_OPACITY.max);
    }
  });

  it('lays the same ink whatever the logo, and falls back when nothing was measured', () => {
    // what a reader sees is opacity x ink: it is the same for a dark logo and a pale one, which is the whole point of deriving it
    for (const ink of [0.5, 0.3, 0.15, 0.08]) {
      expect(watermarkOpacity(ink) * ink).toBeCloseTo(WATERMARK_OPACITY.target, 3);
    }
    // a nearly-white logo is drawn at the strength the ink floor allows - the highest the rule goes - and still lays less ink than the target
    const white = watermarkOpacity(0.01);
    expect(white).toBeCloseTo(WATERMARK_OPACITY.target / WATERMARK_OPACITY.minInk, 3);
    expect(white).toBeLessThanOrEqual(WATERMARK_OPACITY.max);
    expect(white * 0.01).toBeLessThan(WATERMARK_OPACITY.target);
    expect(watermarkOpacity(null)).toBe(WATERMARK_OPACITY.fallback);
    expect(watermarkOpacity(undefined)).toBe(WATERMARK_OPACITY.fallback);
    expect(watermarkOpacity(Number.NaN)).toBe(WATERMARK_OPACITY.fallback);
    // a mid-dark logo lands on the fallback anyway: the constant is what an unmeasured build draws
    expect(watermarkOpacity(0.75)).toBeCloseTo(WATERMARK_OPACITY.fallback, 2);
  });
});

describe('#535 — where the mark sits', () => {
  it.each(['A4', 'A5'] as const)('is centred horizontally and clear of the head and the foot on %s', (paper) => {
    const { width, height } = PAPER_POINTS[paper];
    const share = (value: string) => Number(value.replace('%', '')) / 100;
    const left = share(WATERMARK_BOX.left);
    const boxWidth = share(WATERMARK_BOX.width);
    const top = share(WATERMARK_BOX.top);
    const boxHeight = share(WATERMARK_BOX.height);
    // centred: the same margin either side
    expect(left).toBeCloseTo(1 - left - boxWidth, 6);
    // under the letterhead and the first block (about a quarter of the page), over the foot, and clear of the signature row a
    // prescription puts at about 60 % of its sheet
    expect(top).toBeGreaterThan(0.25);
    expect(top + boxHeight).toBeLessThanOrEqual(0.54);
    // the box is a real area on both papers, not a sliver
    expect(boxWidth * width).toBeGreaterThan(180);
    expect(boxHeight * height).toBeGreaterThan(120);
  });
});
