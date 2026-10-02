/**
 * 021 US13 (research R28) — turns the dental chart / perio graph `<svg>` into a downloadable PNG or
 * SVG image with no extra dependency:
 *  - clone the SVG, inline every element's computed fill/stroke (token classes read through
 *    `getComputedStyle` so the clone carries literal colours once detached from the page's CSS),
 *  - embed Cairo as a base64 `@font-face` in a `<style>` so any text in the chart still renders,
 *  - stamp `xmlns`/explicit width+height, serialise,
 *  - for PNG: `img.decode()` the serialised SVG, draw it on a canvas at 2x (capped so the canvas
 *    never exceeds ~16.7 M px — `createImageData` row limit on some browsers) and `toBlob('image/png')`,
 *  - for SVG: the serialised clone is the download, no `<foreignObject>` involved either way.
 */

const MAX_CANVAS_PIXELS = 16_700_000;

/** Properties whose computed value is worth inlining — keeps the clone small. */
const STYLE_PROPS = [
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'font-family',
  'font-size',
  'font-weight',
  'text-anchor',
] as const;

const inlineComputedStyle = (source: SVGElement, clone: SVGElement) => {
  const computed = window.getComputedStyle(source);
  const declarations = STYLE_PROPS.map((prop) => `${prop}:${computed.getPropertyValue(prop)}`).join(';');
  if (declarations) clone.setAttribute('style', declarations);
  clone.removeAttribute('class');
  const sourceChildren = Array.from(source.children) as SVGElement[];
  const cloneChildren = Array.from(clone.children) as SVGElement[];
  sourceChildren.forEach((child, i) => {
    const clonedChild = cloneChildren[i];
    if (clonedChild) inlineComputedStyle(child, clonedChild);
  });
};

let fontDataUrlCache: string | null = null;

const cairoFontDataUrl = async (): Promise<string> => {
  if (fontDataUrlCache) return fontDataUrlCache;
  const res = await fetch('/fonts/cairo/Cairo-Regular.ttf');
  const buf = await res.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  fontDataUrlCache = `data:font/ttf;base64,${window.btoa(binary)}`;
  return fontDataUrlCache;
};

export interface ExportedSvgOptions {
  /** Pixel size of the source SVG (its viewBox/bounding box) — required to size the clone and canvas. */
  width: number;
  height: number;
  /** Embeds Cairo so any text renders the same offline — skip for charts that draw no text. */
  embedFont?: boolean;
}

/** Builds the detached, style-inlined, font-embedded clone shared by both the PNG and SVG paths. */
const buildClone = async (svg: SVGSVGElement, opts: ExportedSvgOptions): Promise<SVGSVGElement> => {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  inlineComputedStyle(svg, clone);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(opts.width));
  clone.setAttribute('height', String(opts.height));
  clone.setAttribute('viewBox', svg.getAttribute('viewBox') ?? `0 0 ${opts.width} ${opts.height}`);

  if (opts.embedFont) {
    const fontUrl = await cairoFontDataUrl();
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `@font-face { font-family: 'Cairo'; src: url(${fontUrl}) format('truetype'); }`;
    clone.insertBefore(style, clone.firstChild);
  }
  return clone;
};

const serialiseSvg = (svg: SVGSVGElement): string => new XMLSerializer().serializeToString(svg);

/** SVG download — the serialised, style-inlined, font-embedded clone, no `<foreignObject>`. */
export const svgToSvgBlob = async (svg: SVGSVGElement, opts: ExportedSvgOptions): Promise<Blob> => {
  const clone = await buildClone(svg, { ...opts, embedFont: opts.embedFont ?? true });
  return new Blob([serialiseSvg(clone)], { type: 'image/svg+xml' });
};

/** PNG download — rasterises the same clone on a canvas at 2x, capped at ~16.7 M px. */
export const svgToPngBlob = async (svg: SVGSVGElement, opts: ExportedSvgOptions): Promise<Blob> => {
  const clone = await buildClone(svg, { ...opts, embedFont: opts.embedFont ?? true });
  const serialised = serialiseSvg(clone);

  let scale = 2;
  const requestedPixels = opts.width * scale * (opts.height * scale);
  if (requestedPixels > MAX_CANVAS_PIXELS) {
    scale = Math.sqrt(MAX_CANVAS_PIXELS / (opts.width * opts.height));
  }
  const canvasWidth = Math.max(1, Math.floor(opts.width * scale));
  const canvasHeight = Math.max(1, Math.floor(opts.height * scale));

  const img = new Image(canvasWidth, canvasHeight);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialised)}`;
  if (typeof img.decode === 'function') {
    await img.decode();
  } else {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('svg image failed to load'));
    });
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.drawImage(img, 0, 0, canvasWidth, canvasHeight);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas toBlob failed'))), 'image/png');
  });
};

export const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
};
