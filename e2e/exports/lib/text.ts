import type { ParsedPdf } from './pdf';

/**
 * 062 export harness: how the checks compare text. pdf.js hands back Arabic as the glyphs were drawn: a lam-alef ligature or a joined pair can come out with its two letters
 * swapped ("المشرقة" extracts as "المرشقة"), so an Arabic word is compared by its letters as a set (its *skeleton*), never character by character. That still catches a missing,
 * foreign or truncated word; the order and the joining are the snapshot's and the shaping check's job.
 */

const BIDI = /[‎‏‪-‮⁦-⁩]/g;
const TASHKEEL = /[ً-ٰٟـ]/g;
export const ARABIC_LETTER = /[؀-ۿݐ-ݿ]/;

export const stripBidi = (s: string): string => s.replace(BIDI, '');

/** Arabic-Indic and Persian digits as Western ones. */
export const westernDigits = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** The letters of an Arabic word as a sorted string, folded: alef forms, ya, ta marbuta, no marks. */
export const skeleton = (word: string): string =>
  [...stripBidi(word).replace(TASHKEEL, '').replace(/[آأإٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^؀-ۿ\w]/g, '')]
    .sort()
    .join('');

export const words = (text: string): string[] => stripBidi(text).split(/[\s:،,؛;()/\-]+/).filter(Boolean);

/** Every word of the document, Arabic words as skeletons, others lower-cased as drawn. */
export const wordBag = (pdf: ParsedPdf): Set<string> => {
  const bag = new Set<string>();
  for (const w of words(pdf.text)) bag.add(ARABIC_LETTER.test(w) ? `ar:${skeleton(w)}` : `x:${westernDigits(w).toLowerCase()}`);
  return bag;
};

/** One flat string of the document for Latin / digit needles: bidi marks removed, spaces collapsed, digits as Western. */
export const flat = (pdf: ParsedPdf): string => westernDigits(stripBidi(pdf.text)).replace(/\s+/g, ' ');

/**
 * Whether `needle` is on the document. A needle with Arabic letters needs every one of its words present (as skeletons); any other needle must appear as written
 * (digits compared as Western, bidi marks ignored) in the document's text.
 */
export const hasText = (pdf: ParsedPdf, needle: string, bag: Set<string> = wordBag(pdf), text: string = flat(pdf)): boolean => {
  if (ARABIC_LETTER.test(needle)) return words(needle).every((w) => (ARABIC_LETTER.test(w) ? bag.has(`ar:${skeleton(w)}`) : bag.has(`x:${westernDigits(w).toLowerCase()}`)));
  return text.toLowerCase().includes(westernDigits(stripBidi(needle)).replace(/\s+/g, ' ').toLowerCase());
};
