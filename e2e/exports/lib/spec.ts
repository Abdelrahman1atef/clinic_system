/**
 * 062 export harness (FR-060, Amendment A5): what one export promises, written once and checked in both languages. A spec lists the page, the text that must be on it, the
 * identifiers that must keep their order, the tables whose columns must run the right way, and the marks that must be there exactly when the state says.
 */

export type Lang = 'en' | 'ar';

export type MarkName = 'sample' | 'cancelled' | 'draft' | 'test';

/** The words each mark prints, English and Arabic (a mark is present when either is on the page: the visit documents print both languages always). */
export const MARK_TEXT: Record<MarkName, Record<Lang, string>> = {
  sample: { en: 'Sample - wording not confirmed', ar: 'نموذج - الصياغة غير مؤكدة' },
  cancelled: { en: 'CANCELLED', ar: 'ملغى' },
  draft: { en: 'DRAFT', ar: 'مسودة' },
  test: { en: 'TEST DOCUMENT', ar: 'مستند تجريبي' },
};

export interface Sample {
  /** A line of the document (a paragraph, a heading). */
  text: string;
  /** Which margin the line must sit against: `right` for a right-to-left line, `left` for a left-to-right one. */
  side: 'left' | 'right';
}

export interface TableSpec {
  name: string;
  /** The header cells in reading order of the language (the first one is read first). */
  headers: Record<Lang, string[]>;
}

/**
 * #483: a block whose position is part of the document's promise. The page-one snapshots compare a whole sheet at a ratio
 * of the whole sheet, so a block can move 65 pt and stay green; a block is a number, and a number can be asserted.
 *
 * The number is measured off the approved page, not read off the code - a number taken from a reading of the layout would
 * be a second guess layered on the first.
 */
export interface Block {
  /** What the block is, in the words a failure should use: "the totals panel". */
  name: string;
  /** A line the block always prints, which locates it. Per language where the wording differs. */
  line: string | Record<Lang, string>;
  /** The edge of that line that carries the promise. `bottom` is the line's baseline, measured from the page's foot. */
  edge: 'left' | 'right' | 'bottom';
  /** Where that edge must sit: points from the page's left edge, or from its foot for `bottom`. */
  at: number;
  /** Points of slack. Default 2 - a glyph's advance is not its ink, and a rounded coordinate is not a defect. */
  within?: number;
  /** The language this promise is about, when the layout differs between them (the Arabic totals block is mirrored). */
  lang?: Lang;
  /**
   * The band of the page the block lives in, in points from its foot. Needed when the same words are printed twice - an
   * invoice's clinic line is in the letterhead and again in the footer strip - so that the block is located by where it is
   * and not only by what it says.
   */
  in?: { from: number; to: number };
}

export interface ExportSpec {
  id: string;
  title: string;
  /** `A4`, `A5`, or `ticket` (80 mm wide). */
  size: 'A4' | 'A5' | 'ticket';
  /** `language`: the whole page follows the interface language. `bilingual`: both languages always (the visit documents) - the digit rule does not apply to the wording. */
  direction: 'language' | 'bilingual';
  /** Text that must be on the document, per language. An Arabic needle needs every word; any other needle must appear as written. */
  required: Record<Lang, string[]>;
  /** Identifiers that must read in order (never reversed, never split): invoice, file and phone numbers. */
  identifiers?: string[] | Record<Lang, string[]>;
  /**
   * Pieces of one line that must be drawn in this order from the LEFT of the page to the right (062 FR-006): a right-to-left line is listed as it is drawn, so "name - number" in
   * Arabic is `['P-00001', '—', name]`, and an address kept as one left-to-right run is listed in its own order. The check reads the pieces' positions (and, inside one text run,
   * the order of the run) - it does not read the extracted text order, which is unreliable for mixed directions.
   */
  order?: { name: string; parts: Record<Lang, string[]> }[];
  /** Lines whose margin is checked, per language. */
  samples?: Record<Lang, Sample[]>;
  tables?: TableSpec[];
  /** `full` = page x of y, clinic, printed-on and the printing user on every page; `short` = the 80 mm ticket's one line; `none` = no footer promised (yet). */
  footer: 'full' | 'short';
  /** The clinic and the printing user the footer and the letterhead name. */
  clinic: Record<Lang, string>;
  user?: Record<Lang, string>;
  letterhead: boolean;
  /** The expected page count, when it is part of the promise (a short document fits one page). */
  pages?: number;
  marks?: Partial<Record<MarkName, boolean>>;
  /** Text that must never be on the document: one list, or one per language (digits are compared as Western). */
  forbidden?: string[] | Record<Lang, string[]>;
  /** Whether the digit rule (one system per document: Arabic-Indic in Arabic; `latin` = Western digits in both languages, the prescription) applies. Default: yes when the direction follows the language. */
  digits?: 'language' | 'latin' | 'skip';
  /** The blocks whose position is part of the promise (#483): the totals panel, the footer strip, the page line. */
  blocks?: Block[];
  /** Pages are allowed to end short (a long table); default false: a last page of a few lines is an orphan. */
  allowShortLastPage?: boolean;
}

/** The identifiers an export promises in a language (one list for both, or one per language). */
export const identifiersOf = (spec: ExportSpec, lang: Lang): string[] => (Array.isArray(spec.identifiers) ? spec.identifiers : (spec.identifiers?.[lang] ?? []));

export interface Finding {
  exportId: string;
  lang: Lang;
  check: string;
  message: string;
}

export interface CheckContext {
  spec: ExportSpec;
  lang: Lang;
  /** The file on disk, for the checks that need a second reader (#511). */
  file?: string;
}
