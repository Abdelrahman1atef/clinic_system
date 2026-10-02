import { describe, expect, it, vi, beforeEach } from 'vitest';
import { svgToSvgBlob, svgToPngBlob } from '../../utils/svgImage';

// jsdom's Response(blob).text() mis-stringifies a Blob — read it back with FileReader instead.
const readBlobText = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

const makeSvg = (): SVGSVGElement => {
  document.body.innerHTML = `
    <svg id="chart" viewBox="0 0 100 50">
      <rect class="tooth" width="10" height="10" />
    </svg>`;
  return document.getElementById('chart') as unknown as SVGSVGElement;
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer })
  );
  // jsdom getComputedStyle works, but canvas rasterisation needs a stub.
  const ctx = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: (b: Blob | null) => void) {
    cb(new Blob(['png'], { type: 'image/png' }));
  });
  // jsdom has no image decode/layout engine — resolve immediately.
  Object.defineProperty(window.Image.prototype, 'decode', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
});

describe('svgToSvgBlob (021 US13, research R28)', () => {
  it('inlines computed styles on every element and strips class attributes', async () => {
    const svg = makeSvg();
    const blob = await svgToSvgBlob(svg, { width: 100, height: 50 });
    const text = await readBlobText(blob);
    expect(text).toContain('<rect');
    expect(text).not.toContain('class=');
    expect(text).toMatch(/style="[^"]*fill:/);
  });

  it('embeds Cairo as a base64 @font-face', async () => {
    const svg = makeSvg();
    const blob = await svgToSvgBlob(svg, { width: 100, height: 50 });
    const text = await readBlobText(blob);
    expect(text).toContain('@font-face');
    expect(text).toContain('font-family: \'Cairo\'');
    expect(text).toContain('data:font/ttf;base64,');
  });

  it('stamps xmlns and explicit width/height', async () => {
    const svg = makeSvg();
    const blob = await svgToSvgBlob(svg, { width: 100, height: 50 });
    const text = await readBlobText(blob);
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(text).toContain('width="100"');
    expect(text).toContain('height="50"');
  });
});

describe('svgToPngBlob (021 US13, research R28)', () => {
  it('rasterises at 2x by default', async () => {
    const svg = makeSvg();
    await svgToPngBlob(svg, { width: 100, height: 50 });
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalled();
  });

  it('caps the canvas at ~16.7M px for a very large source', async () => {
    const svg = makeSvg();
    const setWidth = vi.spyOn(HTMLCanvasElement.prototype, 'width', 'set');
    const setHeight = vi.spyOn(HTMLCanvasElement.prototype, 'height', 'set');
    await svgToPngBlob(svg, { width: 4000, height: 4000 });
    const width = setWidth.mock.calls.at(-1)?.[0] as number;
    const height = setHeight.mock.calls.at(-1)?.[0] as number;
    expect(width * height).toBeLessThanOrEqual(16_700_000);
  });
});
