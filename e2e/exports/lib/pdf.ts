import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * 062 export harness (FR-060): reads a generated PDF with pdf.js - the text with its position on the page, the page sizes and the embedded fonts - so the checks can say
 * where a line sits (direction, column order, footer) and not only what it says. The extractor is a *reader*: it never changes the file.
 */

export interface Item {
  str: string;
  /** Drawn at an angle - the cancelled watermark is. Its box is the rotated text's, not a line's, so the margin check skips it. */
  rotated?: boolean;
  /** Left edge and baseline in PDF points (origin bottom left). */
  x: number;
  y: number;
  /** Width in points. */
  w: number;
  dir: 'ltr' | 'rtl' | 'ttb';
}

export interface Line {
  /** The items of the line, left to right as drawn. */
  items: Item[];
  /** What the line reads left to right, as drawn (an Arabic run keeps the order pdf.js reports for it). */
  text: string;
  y: number;
  left: number;
  right: number;
}

export interface Page {
  number: number;
  width: number;
  height: number;
  items: Item[];
  lines: Line[];
}

export interface ParsedPdf {
  pages: Page[];
  /** BaseFont names found in the file, e.g. `ABCDEF+Cairo-Regular`. */
  fonts: string[];
  /** All the text of the document in reading order (page by page, top to bottom, left to right as drawn). */
  text: string;
}

/** Items on the same baseline (within `tolerance` points) form one line, ordered by their left edge. */
export const linesOf = (items: Item[], tolerance = 2.5): Line[] => {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const item of sorted) {
    const line = lines.find((l) => Math.abs(l.y - item.y) <= tolerance);
    if (line) line.items.push(item);
    else lines.push({ items: [item], text: '', y: item.y, left: 0, right: 0 });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    // items are separate runs: a visible gap between two of them is a space (an Arabic run next to a Latin one is two items with nothing between them in the text)
    line.text = line.items
      .map((item, index) => (index > 0 && item.x - (line.items[index - 1].x + line.items[index - 1].w) > 1.2 ? ` ${item.str}` : item.str))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    line.left = Math.min(...line.items.map((i) => i.x));
    line.right = Math.max(...line.items.map((i) => i.x + i.w));
  }
  return lines.sort((a, b) => b.y - a.y);
};

export const parsePdf = async (bytes: Uint8Array): Promise<ParsedPdf> => {
  // pdf.js takes ownership of the buffer it is given: hand it a copy and keep ours for the font scan.
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true, isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const pages: Page[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const [x0, y0, x1, y1] = page.view;
    const content = await page.getTextContent();
    const items: Item[] = content.items
      .filter((i): i is typeof i & { str: string; transform: number[]; width: number; dir: string } => 'str' in i && i.str !== '')
      .map((i) => ({
        str: i.str,
        x: i.transform[4],
        y: i.transform[5],
        w: i.width,
        dir: (i.dir as Item['dir']) ?? 'ltr',
        rotated: Math.abs(i.transform[1]) > 0.01 || Math.abs(i.transform[0]) < 0.99,
      }));
    pages.push({ number: n, width: x1 - x0, height: y1 - y0, items, lines: linesOf(items) });
  }
  await task.destroy();
  const latin = Buffer.from(bytes).toString('latin1');
  const fonts = [...new Set([...latin.matchAll(/\/BaseFont\s*\/([A-Za-z0-9+\-_.]+)/g)].map((m) => m[1]))];
  return { pages, fonts, text: pages.map((p) => p.lines.map((l) => l.text).join('\n')).join('\n') };
};
