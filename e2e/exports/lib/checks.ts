import type { Item, ParsedPdf } from './pdf';
import { ARABIC_LETTER, flat, hasText, skeleton, stripBidi, westernDigits, wordBag } from './text';
import { MARK_TEXT, type CheckContext, type MarkName } from './spec';

/**
 * 062 export harness (Amendment A5): the checks every PDF goes through, each a function of the parsed file and its spec that returns what is wrong (empty = fine). Each has a
 * name the known-gaps list refers to. Nothing here knows how a document is built: it only reads the file.
 */

export type Check = (pdf: ParsedPdf, ctx: CheckContext) => string[];

const A4 = { width: 595.28, height: 841.89 };
const A5 = { width: 419.53, height: 595.28 };
const TICKET_WIDTH = 226.77;
const near = (a: number, b: number, tolerance = 2) => Math.abs(a - b) <= tolerance;

const footerZone = (pdf: ParsedPdf, pageNumber: number) => {
  const page = pdf.pages[pageNumber - 1];
  return page.lines.filter((l) => l.y < 56);
};

/** The item that holds `needle` (a Latin needle as a substring, an Arabic one by its words' letters). */
const findItem = (items: Item[], needle: string): Item | undefined =>
  items.find((i) => (ARABIC_LETTER.test(needle) ? needle.split(/\s+/).filter(Boolean).every((w) => skeleton(i.str).includes(skeleton(w)) || false) : westernDigits(stripBidi(i.str)).toLowerCase().includes(needle.toLowerCase())));

export const checks: Record<string, Check> = {
  /** The text the document promises is on it. */
  fields: (pdf, { spec, lang }) => {
    const bag = wordBag(pdf);
    const text = flat(pdf);
    return spec.required[lang].filter((needle) => !hasText(pdf, needle, bag, text)).map((n) => `missing text: "${n}"`);
  },

  /** An identifier reads in order: whole, and not reversed. */
  identifiers: (pdf, { spec }) => {
    const text = flat(pdf);
    const out: string[] = [];
    for (const id of spec.identifiers ?? []) {
      if (!text.includes(id)) out.push(`identifier "${id}" is not on the page whole and in order`);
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
    const first = { ...pdf, text: pdf.pages[0].lines.map((l) => l.text).join('\n') } as ParsedPdf;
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
      for (const header of headers) {
        const hit = pdf.pages.flatMap((p) => p.items).find((i) => findItem([i], header));
        if (!hit) {
          out.push(`${table.name}: header "${header}" not found`);
          continue;
        }
        xs.push(hit.x + hit.w / 2);
      }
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

  /** One digit system per document: no mixing; Arabic-Indic in Arabic, Western in English; identifiers aside. */
  digits: (pdf, { spec, lang }) => {
    if (spec.digits === 'skip' || spec.direction === 'bilingual') return [];
    const text = stripBidi(pdf.text);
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
    if (western.length > 0 && indic.length > 0) out.push(`mixed digit systems: Western ${[...new Set(western)].slice(0, 4).join(', ')} and Arabic-Indic ${[...new Set(indic)].slice(0, 4).join(', ')}`);
    else if (lang === 'ar' && western.length > 0) out.push(`Western digits in an Arabic document: ${[...new Set(western)].slice(0, 5).join(', ')}`);
    else if (lang === 'en' && indic.length > 0) out.push(`Arabic-Indic digits in an English document: ${[...new Set(indic)].slice(0, 5).join(', ')}`);
    return out;
  },

  /** Arabic is shaped and the font that shapes it is embedded: Cairo, no replacement glyph, no unmapped presentation forms. */
  shaping: (pdf) => {
    const out: string[] = [];
    if (!pdf.fonts.some((f) => /cairo/i.test(f))) out.push(`no Cairo font embedded (fonts: ${pdf.fonts.join(', ') || 'none'})`);
    if (/[�\u0000]/.test(pdf.text)) out.push('a replacement or null glyph is in the text (a missing glyph, .notdef)');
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
  forbidden: (pdf, { spec }) => {
    const text = flat(pdf).toLowerCase();
    return (spec.forbidden ?? []).filter((f) => text.includes(f.toLowerCase())).map((f) => `forbidden text printed: "${f}"`);
  },
};

export const CHECK_NAMES = Object.keys(checks);
