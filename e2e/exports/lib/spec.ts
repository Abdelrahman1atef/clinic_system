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
}
