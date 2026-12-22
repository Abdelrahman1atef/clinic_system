/**
 * Breaks one foot line into the lines it prints on. react-pdf, laying out a long Arabic paragraph inside the anchor, can break inside a word instead of at the
 * space before it - "محافظة الدقهلية" came out as "محافظة ال" on one line and "دقهلية" on the next - so the anchor hands it lines that already fit and the only
 * break it has to make is the one it cannot avoid, a single word wider than the line.
 *
 * The width of a line is estimated from the type size: Cairo sets about 0.41 em per Arabic letter and about 0.5 em per Latin one, and the estimate here is
 * deliberately under both, so a line can come out short but does not overflow the margin.
 */
const EM_PER_CHAR = { arabic: 0.47, latin: 0.56 } as const;

export const wrapFootLine = (text: string, width: number, fontSize: number): string[] => {
  const emPerChar = /[\u0600-\u06FF]/.test(text) ? EM_PER_CHAR.arabic : EM_PER_CHAR.latin;
  const budget = Math.max(1, Math.floor(width / (emPerChar * fontSize)));
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= budget) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    // A single word wider than the line is the one case that has to break inside itself; the renderer would do the same, at a place of its choosing.
    let rest = word;
    while (rest.length > budget) {
      lines.push(rest.slice(0, budget));
      rest = rest.slice(budget);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines;
};

/**
 * The print standard (`docs/design/pdf-print-standard.md`): the one set of numbers every PDF is laid out with. A document picks a paper size and uses these
 * values; it does not invent its own margin, size or gap.
 *
 * Why the numbers matter: Cairo declares a line height of 1.875 em, so every line of every document used to take almost twice its font size and a page filled
 * with air (a three-line invoice reached 72 % of an A4 sheet). Leading is set explicitly, so a line is 1.35 x its size, and the type scale is the only source of
 * size differences: no document sets its own fontSize for a heading.
 */
export const PRINT = {
  /** The page margins in points: 36 pt = 12.7 mm, wider than the 10 mm of the old print and inside every printer's non-printing border. */
  margin: 30,
  /** The strip at the foot of the page the footer is drawn in; the page keeps this much room under its content. */
  footer: { room: 22, bottom: 14, size: 7.5 },
  /** The type scale, in points: body 9.5, secondary 8.5, section heading 10.5, document title 15. */
  type: { body: 9.5, small: 8.5, section: 10.5, title: 15, org: 12.5, table: 9, tableSmall: 8 },
  /** Leading, as a multiple of the size: body 1.35, a table cell 1.25, a heading 1.2. */
  /**
   * Leading, as a multiple of a line's own box. react-pdf multiplies the value by the fontSize when the style sets one, and by the font's natural line box (Cairo: 1.875 em)
   * when the size is inherited - so a style that sets only a leading uses the second form and a value near 1 is far too tall. Both forms are named here.
   */
  leading: { body: 0.75, table: 0.72, heading: 1.25, small: 1.4 },
  /** The spacing scale, in points: 2 4 6 8 12 16. Every gap in a document is one of these. */
  space: { xs: 2, sm: 4, md: 6, lg: 8, xl: 14, xxl: 18 },
  /**
   * A key-value block (a section's rows) is this share of the content width, anchored at the reading start: 40 %. A label pinned to one page edge and its
   * value to the other leaves a 500 pt void between them - the defect this replaces.
   */
  blockWidth: '40%',
  /** The share of a key-value block the value takes; the label takes the rest. */
  valueWidth: '52%',
  /** A5 keeps the same structure at a smaller scale (the prescription). */
  a5: { margin: 24, body: 9, section: 10, title: 13 },
} as const;
