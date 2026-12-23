import type { Item, ParsedPdf } from './pdf';
import { ARABIC_LETTER, flat, hasText, skeleton, stripBidi, westernDigits, wordBag, words } from './text';
import { popplerText } from './poppler';
import { MARK_TEXT, identifiersOf, type CheckContext, type MarkName } from './spec';

/**
 * 062 export harness (Amendment A5): the checks every PDF goes through, each a function of the parsed file and its spec that returns what is wrong (empty = fine). Each has a
 * name the known-gaps list refers to. Nothing here knows how a document is built: it only reads the file.
 */

export type Check = (pdf: ParsedPdf, ctx: CheckContext) => string[];

const A4 = { width: 595.28, height: 841.89 };
const A5 = { width: 419.53, height: 595.28 };
const TICKET_WIDTH = 226.77;
const near = (a: number, b: number, tolerance = 2) => Math.abs(a - b) <= tolerance;

/**
 * The letters of an Arabic word in the order they were written, folded the same way `skeleton` folds them but not sorted -
 * this is the comparison that can see a transposition (#511).
 */
const ordered = (word: string): string =>
  [...stripBidi(word).replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627').replace(/\u0649/g, '\u064A').replace(/\u0629/g, '\u0647')]
    .filter((c) => ARABIC_LETTER.test(c))
    .join('');

/**
 * Whether a line holds `needle`: as written for Latin text, and for Arabic by the letters of each word (pdf.js draws a
 * lam-alef or a joined pair with its letters swapped, so the same text is compared as a set of letters, as `text.ts` does).
 */
const holds = (text: string, needle: string): boolean => {
  if (!ARABIC_LETTER.test(needle)) return text.includes(needle);
  const wanted = needle.split(/\s+/).filter(Boolean).map(skeleton);
  const have = new Set(text.split(/[\s:،,؛;()/-]+/).filter(Boolean).map(skeleton));
  return wanted.every((w) => have.has(w));
};

const footerZone = (pdf: ParsedPdf, pageNumber: number) => {
  const page = pdf.pages[pageNumber - 1];
  return page.lines.filter((l) => l.y < 56);
};

/**
 * The item that holds `needle`: an Arabic needle when every one of its words is among the item's words (as letter sets, see text.ts), any other needle as a whole word or phrase
 * ("Tooth" never matches inside "Tooth numbering").
 */
const findItem = (items: Item[], needle: string): Item | undefined => {
  if (ARABIC_LETTER.test(needle)) {
    const wanted = needle.split(/\s+/).filter(Boolean).map(skeleton);
    return items.find((i) => {
      const have = new Set(i.str.split(/[\s:،,؛;()/-]+/).filter(Boolean).map(skeleton));
      return wanted.every((w) => have.has(w));
    });
  }
  const wanted = westernDigits(stripBidi(needle)).toLowerCase();
  const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  return items.find((i) => {
    const text = westernDigits(stripBidi(i.str)).toLowerCase();
    for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
      if (!isWordChar(text[at - 1]) && !isWordChar(text[at + wanted.length])) return true;
    }
    return false;
  });
};

export const checks: Record<string, Check> = {
  /** The text the document promises is on it. */
  fields: (pdf, { spec, lang }) => {
    const bag = wordBag(pdf);
    const text = flat(pdf);
    return spec.required[lang].filter((needle) => !hasText(pdf, needle, bag, text)).map((n) => `missing text: "${n}"`);
  },

  /** An identifier reads in order: whole, and not reversed. */
  identifiers: (pdf, { spec, lang }) => {
    const text = flat(pdf);
    const out: string[] = [];
    for (const id of identifiersOf(spec, lang)) {
      if (!text.includes(id)) out.push(`identifier "${id}" is not on the page whole and in order`);
    }
    return out;
  },

  /** Pieces of a line are drawn in the order the spec lists them, from the left of the page to the right (positions of the pieces; inside one run, the order of the run). */
  order: (pdf, { spec, lang }) => {
    const out: string[] = [];
    for (const group of spec.order ?? []) {
      const parts = group.parts[lang];
      const items = pdf.pages.flatMap((p) => p.items);
      const found = parts.map((part) => ({ part, item: findItem(items, part) }));
      const missing = found.filter((f) => !f.item).map((f) => f.part);
      if (missing.length > 0) {
        out.push(`${group.name}: not found on the page: ${missing.join(' | ')}`);
        continue;
      }
      for (let i = 1; i < found.length; i += 1) {
        const a = found[i - 1].item!;
        const b = found[i].item!;
        const inRun = (item: Item, part: string) => westernDigits(stripBidi(item.str)).toLowerCase().indexOf(westernDigits(stripBidi(part)).toLowerCase());
        const ok = a === b ? inRun(a, found[i - 1].part) < inRun(b, found[i].part) : a.x < b.x;
        if (!ok) out.push(`${group.name}: "${found[i].part}" should be drawn to the right of "${found[i - 1].part}"`);
      }
    }
    return out;
  },

  /** The page size is the one the export promises. */
  size: (pdf, { spec }) => {
    const first = pdf.pages[0];
    if (spec.size === 'ticket') return near(first.width, TICKET_WIDTH, 2) ? [] : [`page width ${first.width.toFixed(1)} pt, expected the 80 mm ticket (${TICKET_WIDTH} pt)`];
    const want = spec.size === 'A4' ? A4 : A5;
    return near(first.width, want.width, 2) && near(first.height, want.height, 2) ? [] : [`page is ${first.width.toFixed(0)} x ${first.height.toFixed(0)} pt, expected ${spec.size}`];
  },

  /** Page count, and no orphan last page. */
  layout: (pdf, { spec }) => {
    const out: string[] = [];
    if (spec.pages !== undefined && pdf.pages.length !== spec.pages) out.push(`${pdf.pages.length} page(s), expected ${spec.pages}`);
    if (pdf.pages.length > 1 && !spec.allowShortLastPage) {
      const last = pdf.pages[pdf.pages.length - 1];
      const body = last.lines.filter((l) => l.y >= 56);
      if (body.length <= 4) out.push(`the last page (${last.number}) holds only ${body.length} line(s): an orphan block`);
    }
    return out;
  },

  /**
   * #483: every line of ink sits inside the page's own margin. The snapshots compare a whole sheet, and a sheet is mostly
   * white - a block can move or shrink and stay under a 2% ratio. This is the same question asked of the numbers the file
   * already carries: where does the leftmost line start, where does the rightmost end. The margins are the print
   * standard's (`client/src/reports/printStandard.ts`: 30 pt on A4, 24 pt on A5), and the ticket's own 10 pt, which is
   * what its pages measure. One point of slack: a glyph's advance is not its ink, and a rounded coordinate is not a defect.
   */
  margins: (pdf, { spec }) => {
    const out: string[] = [];
    const margin = spec.size === 'ticket' ? 10 : spec.size === 'A5' ? 24 : 30;
    const SLACK = 1;
    for (const page of pdf.pages) {
      // a rotated run (the cancelled watermark) has a box that says nothing about a line's margin
      const lines = page.lines.filter((l) => l.items.some((i) => !i.rotated));
      if (lines.length === 0) continue;
      const left = Math.min(...lines.map((l) => l.left));
      const right = Math.max(...lines.map((l) => l.right));
      if (left < margin - SLACK) out.push(`page ${page.number}: the leftmost line starts at ${left.toFixed(1)} pt, ${(margin - left).toFixed(1)} pt outside the ${margin} pt margin`);
      if (right > page.width - margin + SLACK) out.push(`page ${page.number}: the rightmost line ends at ${right.toFixed(1)} pt, ${(right - (page.width - margin)).toFixed(1)} pt past the ${margin} pt margin`);
    }
    return out;
  },

  /**
   * #483: the blocks whose position is part of the promise, read off the coordinates the file already carries. A line that
   * is not on any page is a failure too - a block that disappears is a bigger change than one that moves.
   */
  blocks: (pdf, { spec, lang }) => {
    const out: string[] = [];
    for (const block of spec.blocks ?? []) {
      if (block.lang && block.lang !== lang) continue;
      const needle = typeof block.line === 'string' ? block.line : block.line[lang];
      const within = block.within ?? 2;
      const hits = pdf.pages.flatMap((page) =>
        page.lines
          .filter((l) => holds(l.text, needle) && (!block.in || (l.y >= block.in.from && l.y <= block.in.to)))
          .map((line) => ({ page: page.number, line }))
      );
      if (hits.length === 0) {
        out.push(`${block.name}: no page prints "${needle}", so the block is not where the promise says it is`);
        continue;
      }
      for (const { page, line } of hits) {
        const at = block.edge === 'left' ? line.left : block.edge === 'right' ? line.right : line.y;
        if (Math.abs(at - block.at) > within) {
          out.push(`${block.name}: on page ${page} the "${needle}" line's ${block.edge} edge is at ${at.toFixed(1)} pt, ${(at - block.at).toFixed(1)} pt from the ${block.at} pt it promises`);
        }
      }
    }
    return out;
  },

  /**
   * #511: does the file's own text say what the page draws? Every other Arabic check compares by skeleton - the letters as a
   * set - because pdf.js reorders the letters of words that are drawn correctly. That makes a transposition invisible: the
   * invoice's tax number reads back as `الرضييب` where the page draws `الضريبي`, the same seven letters, and fifteen
   * documents carried it while the matrix stayed green.
   *
   * So the comparison uses a second reader that shares no code with pdf.js. A word is reported only when **both readers
   * agree with each other and differ from the document's own wording**: where they disagree, the reader is at fault and the
   * file is not, and a check that fired on those would be right about nothing.
   *
   * A missing `pdftotext` is a failure, not a skip. A round trip that cannot compare is not a round trip that passed.
   */
  roundtrip: (pdf, { spec, lang, file }) => {
    if (lang !== 'ar') return [];
    if (!file) return ['the round trip needs the file on disk and was given none'];
    const other = popplerText(file);
    if (other === null) {
      return ['pdftotext is not installed, so the text layer cannot be compared with a second reader - install poppler-utils; a check that cannot compare must not pass'];
    }
    const mine = words(pdf.text);
    const theirs = words(other);
    const out: string[] = [];
    for (const needle of spec.required[lang]) {
      for (const word of needle.split(/\s+/).filter((w) => ARABIC_LETTER.test(w))) {
        const sk = skeleton(word);
        const a = mine.find((w) => ARABIC_LETTER.test(w) && skeleton(w) === sk);
        const b = theirs.find((w) => ARABIC_LETTER.test(w) && skeleton(w) === sk);
        // one reader does not see the word at all: that is a different question (a missing word), not a transposition
        if (!a || !b) continue;
        if (ordered(a) === ordered(b) && ordered(a) !== ordered(word)) {
          out.push(`"${word}" reads back as "${ordered(a)}" from both readers: the page draws the document's word and the text layer carries another`);
        }
      }
    }
    return [...new Set(out)];
  },

  /** Footer: page x of y on every page, the clinic, the printing user (full); the clinic alone (short). */
  footer: (pdf, { spec, lang }) => {
    const out: string[] = [];
    const total = pdf.pages.length;
    for (const page of pdf.pages) {
      const zone = footerZone(pdf, page.number);
      const joined = westernDigits(stripBidi(zone.map((l) => l.text).join(' | ')));
      if (zone.length === 0) {
        out.push(`page ${page.number}: no footer`);
        continue;
      }
      if (!hasText(pdf, spec.clinic[lang], wordBag({ ...pdf, text: joined } as ParsedPdf), joined)) out.push(`page ${page.number}: the footer does not name the clinic`);
      if (spec.footer === 'full') {
        const m = joined.match(/(?:page|صفحة)\D{0,12}(\d+)\D{0,12}(?:of|من|\/)\D{0,12}(\d+)/i);
        if (!m) out.push(`page ${page.number}: the footer has no "page x of y"`);
        else if (Number(m[1]) !== page.number || Number(m[2]) !== total) out.push(`page ${page.number}: the footer says ${m[1]} of ${m[2]}, expected ${page.number} of ${total}`);
        if (spec.user && !hasText(pdf, spec.user[lang], wordBag({ ...pdf, text: joined } as ParsedPdf), joined)) out.push(`page ${page.number}: the footer does not name the printing user`);
      }
    }
    return out;
  },

  /** The letterhead names the clinic on the first page, in the language (and both languages for a bilingual document). */
  letterhead: (pdf, { spec, lang }) => {
    if (!spec.letterhead) return [];
    // the footer names the clinic too: only what sits above the footer zone is the letterhead
    const first = { ...pdf, text: pdf.pages[0].lines.filter((l) => l.y >= 56).map((l) => l.text).join('\n') } as ParsedPdf;
    const names = spec.direction === 'bilingual' ? [spec.clinic.en, spec.clinic.ar] : [spec.clinic[lang]];
    return names.filter((n) => !hasText(first, n)).map((n) => `the first page has no letterhead naming "${n}"`);
  },

  /** A line sits against the margin its direction says: right for right-to-left, left for left-to-right. */
  direction: (pdf, { spec, lang }) => {
    const out: string[] = [];
    for (const sample of spec.samples?.[lang] ?? []) {
      let found = false;
      for (const page of pdf.pages) {
        const line = page.lines.find((l) => hasText({ ...pdf, text: l.text } as ParsedPdf, sample.text));
        if (!line) continue;
        found = true;
        const margin = sample.side === 'right' ? page.width - line.right : line.left;
        if (margin > 40) out.push(`"${sample.text.slice(0, 40)}" should sit against the ${sample.side} margin but is ${margin.toFixed(0)} pt in`);
        break;
      }
      if (!found) out.push(`sample line not found: "${sample.text.slice(0, 40)}"`);
    }
    return out;
  },

  /** Table columns run the way the language reads: header cells left to right as written in English, right to left in Arabic. */
  columns: (pdf, { spec, lang }) => {
    const out: string[] = [];
    for (const table of spec.tables ?? []) {
      const headers = table.headers[lang];
      const xs: number[] = [];
      // the header row: of the lines of a page, the one that holds most of the headers (a header word also appears in totals labels above the table)
      const rows = pdf.pages.flatMap((p) => p.lines.map((l) => ({ line: l, hits: headers.map((h) => findItem(l.items, h)) })));
      const best = rows.reduce<(typeof rows)[number] | undefined>((a, r) => (r.hits.filter(Boolean).length > (a?.hits.filter(Boolean).length ?? 0) ? r : a), undefined);
      headers.forEach((header, index) => {
        const hit = best?.hits[index] ?? pdf.pages.flatMap((p) => p.items).find((i) => findItem([i], header));
        if (!hit) out.push(`${table.name}: header "${header}" not found`);
        else xs.push(hit.x + hit.w / 2);
      });
      if (xs.length !== headers.length) continue;
      for (let i = 1; i < xs.length; i += 1) {
        // a bilingual document is one left-to-right page whatever the interface language: its columns always run left to right
        const rtl = lang === 'ar' && spec.direction === 'language';
        const ok = rtl ? xs[i] < xs[i - 1] : xs[i] > xs[i - 1];
        if (!ok) out.push(`${table.name}: column "${headers[i]}" is on the wrong side of "${headers[i - 1]}" for ${rtl ? 'right-to-left' : 'left-to-right'}`);
      }
    }
    return out;
  },

  /**
   * #463: a table that runs past one page repeats its column headers at the top of every page it continues onto. A reader
   * who picks up page 2 must not see rows of figures with nothing above them naming the columns.
   *
   * Read off the file's own coordinates, with no per-document declaration. The header row is found where the spec's header
   * cells are (the lookup the `columns` check uses); a line on a later page is a row of that table when it has at least as
   * many cells as the header row and starts at the same left edge (6 pt), and on such a page the header cells must sit
   * **above** the first of those rows - not merely somewhere on the page, because a document can start a second table
   * lower down and its header would then be below the rows that lost theirs. Measured on the statement (page 2 of 3): the
   * rows of Table 1 run from y 800.5 down, and the only header cells on the page are Table 2's at y 381.3 - the
   * continuation carries none, which is what this asserts against.
   */
  continued: (pdf, { spec, lang }) => {
    const out: string[] = [];
    // Three, not one: at one, two pages of the registry fire that are not continuations - the revenue report's page 2 opens the
    // "by payment method" table, whose own header row has the same cell count and reading edge as the rows of the table above
    // it, and the perio report's page 2 opens with a summary row that matches the readings table's columns by accident. Three
    // rows of the same table is the smallest number that is a continuation and not another block that happens to share the
    // columns; the statement's continuation carries about twenty.
    const ROWS = 3;
    const cells = (line: { items: Item[] }) => line.items.filter((i) => i.str.trim() !== '').length;
    for (const table of spec.tables ?? []) {
      const headers = table.headers[lang];
      const first = pdf.pages.map((p) => ({ p, line: p.lines.find((l) => headers.every((h) => l.items.some((i) => findItem([i], h)))) })).find((x) => x.line);
      if (!first?.line) continue; // no page prints the header row: the `columns` check's finding, not this one
      const headerLine = first.line;
      const cellCount = cells(headerLine);
      // the reading start of the table is the header row's left edge in English and its right edge in Arabic, so either edge may anchor a row
      const rowLike = (line: { items: Item[]; left: number; right: number }) =>
        cells(line) >= cellCount && (Math.abs(line.left - headerLine.left) <= 6 || Math.abs(line.right - headerLine.right) <= 6);
      // only the pages after the one that prints the header row: a page that holds two tables has rows of the second below the first's header, and that is not a continuation
      for (const page of pdf.pages.filter((p) => p.number > first.p.number)) {
        const rows = page.lines.filter((l) => l.y >= 56 && rowLike(l));
        if (rows.length < ROWS) continue;
        const firstRow = Math.max(...rows.map((l) => l.y));
        const missing = headers.filter((h) => !page.items.some((i) => findItem([i], h) && i.y > firstRow - 2));
        if (missing.length > 0) out.push(`${table.name}: page ${page.number} continues the table from y ${firstRow.toFixed(1)} with no column header above it (missing: ${missing.join(', ')})`);
      }
    }
    return out;
  },

  /** One digit system per document: no mixing; Arabic-Indic in Arabic, Western in English; identifiers aside. */
  digits: (pdf, { spec, lang }) => {
    if (spec.digits === 'skip' || spec.direction === 'bilingual') return [];
    // the export's declared identifiers (a tooth code, a file number) keep Western digits in every language: they are not counted
    let text = stripBidi(pdf.text);
    // a declared identifier is taken out where it stands as a whole run (a declared building number 1234 is not taken out of the middle of a tax number)
    for (const identifier of identifiersOf(spec, lang)) {
      const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp(`(?<![0-9٠-٩])${escaped}(?![0-9٠-٩])`, 'g'), ' ');
    }
    const western: string[] = [];
    const indic: string[] = [];
    for (const m of text.matchAll(/[0-9٠-٩۰-۹]+(?:[.,٫٬][0-9٠-٩۰-۹]+)*/g)) {
      const run = m[0];
      const before = text.slice(Math.max(0, m.index - 3), m.index);
      const after = text.slice(m.index + run.length, m.index + run.length + 3);
      const digitsOnly = westernDigits(run).replace(/\D/g, '');
      const identifier = /[A-Za-z]-?$/.test(before) || /^-[A-Za-z0-9]/.test(after) || /\+$/.test(before) || digitsOnly.length >= 7 || /\d-$/.test(before) || /^-\d/.test(after);
      if (identifier) continue;
      (/[٠-٩۰-۹]/.test(run) ? indic : western).push(run);
    }
    const out: string[] = [];
    if (spec.digits === 'latin') {
      if (indic.length > 0) out.push(`Arabic-Indic digits in a document that prints Latin digits throughout: ${[...new Set(indic)].slice(0, 5).join(', ')}`);
      return out;
    }
    if (western.length > 0 && indic.length > 0) out.push(`mixed digit systems: Western ${[...new Set(western)].slice(0, 4).join(', ')} and Arabic-Indic ${[...new Set(indic)].slice(0, 4).join(', ')}`);
    else if (lang === 'ar' && western.length > 0) out.push(`Western digits in an Arabic document: ${[...new Set(western)].slice(0, 5).join(', ')}`);
    else if (lang === 'en' && indic.length > 0) out.push(`Arabic-Indic digits in an English document: ${[...new Set(indic)].slice(0, 5).join(', ')}`);
    return out;
  },

  /** Arabic is shaped and the font that shapes it is embedded: Cairo, no replacement glyph, no unmapped presentation forms. */
  shaping: (pdf) => {
    const out: string[] = [];
    if (!pdf.fonts.some((f) => /cairo/i.test(f))) out.push(`no Cairo font embedded (fonts: ${pdf.fonts.join(', ') || 'none'})`);
    if (pdf.text.includes(String.fromCharCode(0xfffd))) out.push('a replacement glyph (U+FFFD) is in the text: a missing glyph (.notdef)');
    // a glyph the font file maps to no letter comes back as a control character (a lam-alef ligature as U+0007): the text cannot be copied, searched or read by a screen reader
    const control = [...pdf.text].find((c) => c.charCodeAt(0) < 32 && c !== '\n' && c !== '\t' && c !== '\r');
    if (control) out.push(`a glyph with no text mapping (U+${control.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}) is in the text: the PDF text cannot be copied or searched`);
    if (/[ﭐ-﷿ﹰ-﻿]/.test(pdf.text)) out.push('unmapped Arabic presentation forms in the text (shaping did not map back to letters)');
    return out;
  },

  /** No translation key, no placeholder, no JavaScript leftovers in the printed text. */
  rawkeys: (pdf) => {
    const text = stripBidi(pdf.text);
    const out: string[] = [];
    const left = text.match(/\b(?:undefined|NaN|null)\b|\[object Object\]|\{\{|\}\}/);
    if (left) out.push(`leftover "${left[0]}" in the text`);
    const key = text.match(/\b(?:visitDocumentReports|visitDocuments|prescriptions|intake|dental|reports|common|errors|timeline|hub|billing|invoice|payment|statement|cashCounts|collections|ticket|cashSummary|business|perio|chart|skin|nav|roles|messages|einvoice)\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*\b/);
    if (key) out.push(`untranslated key "${key[0]}" printed`);
    return out;
  },

  /**
   * react-pdf with Cairo drops the space before the word في ("في", in) in right-to-left text: "موافقتك في" is drawn and read as one word. A word that ends in
   * في and is not one of the few real ones is that glue.
   */
  spaces: (pdf) => {
    const REAL = new Set(['إضافي', 'اضافي', 'كافي', 'ثقافي', 'وظيفي', 'الوظيفي', 'عرفي', 'حرفي', 'صافي', 'الصافي', 'الإضافي', 'الاضافي', 'الكافي', 'الثقافي', 'وصفي', 'الوصفي', 'تعريفي', 'التعريفي', 'تعريفية', 'لملفي']);
    const glued = new Set<string>();
    for (const m of stripBidi(pdf.text).matchAll(/[ء-ْ]{3,}في(?![ء-ي])/g)) if (!REAL.has(m[0])) glued.add(m[0]);
    return [...glued].slice(0, 6).map((w) => `the space before "في" was dropped: "${w}" is one word on the page`);
  },

  /** A date is never printed as raw ISO text. */
  dates: (pdf) => {
    const text = westernDigits(stripBidi(pdf.text));
    const m = text.match(/(?<![A-Za-z0-9-])\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}[:\d.]*Z?)?(?![\d-])/);
    return m ? [`raw ISO date "${m[0]}" printed: dates are long and localised`] : [];
  },

  /** Marks (sample, cancelled, draft, test) are on the page exactly when the state says. */
  marks: (pdf, { spec }) => {
    const out: string[] = [];
    const bag = wordBag(pdf);
    const text = flat(pdf);
    for (const name of Object.keys(MARK_TEXT) as MarkName[]) {
      const expected = spec.marks?.[name] ?? false;
      const present = hasText(pdf, MARK_TEXT[name].en, bag, text) || hasText(pdf, MARK_TEXT[name].ar, bag, text);
      if (expected && !present) out.push(`the ${name} mark should be on the document and is not`);
      if (!expected && present) out.push(`the ${name} mark is on the document but the state does not call for it`);
    }
    return out;
  },

  /** Text that must never print. */
  forbidden: (pdf, { spec, lang }) => {
    const text = flat(pdf).toLowerCase();
    const list = Array.isArray(spec.forbidden) ? spec.forbidden : (spec.forbidden?.[lang] ?? []);
    return list.filter((f) => text.includes(westernDigits(stripBidi(f)).toLowerCase())).map((f) => `forbidden text printed: "${f}"`);
  },
};

export const CHECK_NAMES = Object.keys(checks);
