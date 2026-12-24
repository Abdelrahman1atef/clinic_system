/**
 * #535: the clinic's logo as the watermark of every report and prescription.
 *
 * The mark is the organisation's own logo, the one uploaded in clinic settings and already drawn in the letterhead - never a fixed
 * asset, and never the product's own mark. It is a background layer of the page, not a state label: the state labels ("CANCELLED" on
 * a cancelled prescription, the e-invoice test label) are untouched and a document that carries one keeps it as its only mark, because
 * a diagonal full-width label and a centred watermark cannot both sit on an A5 sheet without one covering the other. That rule lives
 * here and in the two page shells, so no call site decides it for itself.
 *
 * No logo set: nothing is drawn - no placeholder box, no grey square, no product mark. A clinic without a logo gets a document
 * without a watermark, which is the honest rendering of "there is no logo".
 */

/** The paper a document prints on (053: A5 is the prescription's size unless the clinic prints it on A4). */
export type ReportPaper = 'A4' | 'A5';

/** The two papers react-pdf draws, in points - what a layout is measured against. */
export const PAPER_POINTS: Record<ReportPaper, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  A5: { width: 419.53, height: 595.28 },
};

/**
 * The watermark's box, as shares of the page: centred horizontally (left + width = 100 %), its top at 28 % of the page and 26 % of the
 * page tall. That is the band a report's body occupies - under the letterhead, the title and the first block, and clear of the
 * signature and stamp boxes, which a prescription puts at about 60 % of its A5 sheet. The first rendering put the mark at 34 %-64 %
 * and it sat across those boxes, which is a line that has to be signed; 28 %-54 % is the body and nothing else. The image is fitted
 * into the box (`objectFit: contain`), so a wide logo and a square one are both drawn whole and undistorted.
 */
export const WATERMARK_BOX = { top: '28%', left: '22.5%', width: '55%', height: '26%' } as const;

/**
 * How strong the mark is, and why it is derived rather than fixed.
 *
 * What a reader sees is the ink the mark lays on white paper, which is `opacity x ink`. A fixed alpha therefore reads differently for
 * every clinic: a solid black logo at 6 % is a grey slab, and a pale one at 6 % is invisible - a rendering of the first proof showed
 * exactly that, a pale logo at the old ceiling of 0.14 measured a band no darker than the paper. So the opacity is solved from the
 * logo's own ink (its mean darkness, `inkOfLogoPixels`) for a constant `target` of laid ink: a dark logo lands near `min`, a pale one
 * needs a much higher alpha - which is still a pale mark, because the pixels it is drawing are pale. `minInk` keeps a nearly-white
 * logo from asking for a full-strength mark, and the result stays inside [min, max]. `fallback` is what a document gets when nothing
 * measured the logo (a build outside the browser - the export harness - or a logo the canvas cannot read, such as an SVG without an
 * intrinsic size): the value a mid-dark logo lands on anyway.
 */
export const WATERMARK_OPACITY = { fallback: 0.06, min: 0.05, max: 0.6, target: 0.045, minInk: 0.08 } as const;

/** The opacity a logo of this ink is drawn at; `null` (unmeasured) keeps the fallback. */
export const watermarkOpacity = (ink: number | null | undefined): number => {
  if (ink === null || ink === undefined || !Number.isFinite(ink)) return WATERMARK_OPACITY.fallback;
  const inkOf = Math.min(1, Math.max(0, ink));
  const wanted = WATERMARK_OPACITY.target / Math.max(WATERMARK_OPACITY.minInk, inkOf);
  const clamped = Math.min(WATERMARK_OPACITY.max, Math.max(WATERMARK_OPACITY.min, wanted));
  return Math.round(clamped * 1000) / 1000;
};

/**
 * The ink of a decoded logo: the mean darkness of its visible pixels (0 is white, 1 is black), weighted by alpha so a transparent
 * background does not count as ink. `null` when no pixel is visible at all (an empty or fully transparent image), which leaves the
 * fallback in place rather than drawing an invisible mark at full strength.
 */
export const inkOfLogoPixels = (rgba: ArrayLike<number>): number | null => {
  let weight = 0;
  let ink = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const alpha = (rgba[i + 3] ?? 0) / 255;
    if (alpha <= 0.03) continue;
    const luminance = (0.2126 * (rgba[i] ?? 0) + 0.7152 * (rgba[i + 1] ?? 0) + 0.0722 * (rgba[i + 2] ?? 0)) / 255;
    weight += alpha;
    ink += alpha * (1 - luminance);
  }
  return weight === 0 ? null : ink / weight;
};

/**
 * Measures a logo the page has already decoded, once, where the logo is turned into a data URL for the document (the prescription's
 * print, the visit documents' print, the letterhead of a billing document). The picture is drawn at 32 x 32 and its pixels read back:
 * the logo is same-origin or a `data:` URL, so the canvas is never tainted. A canvas that is missing (node, a test) or a picture that
 * will not decode returns `null` and the caller keeps the fallback opacity - a watermark is never worth failing a print over.
 */
export const logoInk = async (src: string): Promise<number | null> => {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, 32, 32);
    return inkOfLogoPixels(context.getImageData(0, 0, 32, 32).data);
  } catch {
    return null;
  }
};

/** The opacity to draw a logo at, measured from the logo itself; the fallback when it cannot be measured. */
export const logoWatermarkOpacity = async (src: string): Promise<number> => watermarkOpacity(await logoInk(src));
