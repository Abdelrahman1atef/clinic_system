import type { TFunction } from 'i18next';

/**
 * 062 FR-001: who and where a document is printed for - the clinic and the person at the printer - read by the one shared page footer. It is set once by the app
 * (`layout/PrintContextSync`) and by the export harness, not passed through every report: builds run one at a time (`renderPdfBlob`), so what a build reads is what was set
 * when it was asked for. Without a context (a build outside the app) the footer is left out and the document is otherwise unchanged.
 */
export interface PrintName {
  name: string;
  name_ar?: string | null;
}

/**
 * #535: the clinic of the print context also carries its logo, so a document whose letterhead comes from the session can
 * draw the watermark. It used to be the name alone, which left every document that passes `clinicLetterhead` and no
 * organisation with nothing to draw.
 */
export interface PrintClinic extends PrintName {
  /** The logo as a `data:` URL (react-pdf cannot read an object URL), or null when the clinic has none. */
  logo?: string | null;
  /** The opacity the logo's own ink asks for (`reports/watermark.ts`); absent, the shell uses its fixed fallback. */
  logo_opacity?: number | null;
}

export interface PrintContext {
  clinic: PrintClinic | null;
  user: PrintName | null;
  timeFormat: '12h' | '24h';
  t: TFunction;
  /** The printing moment (the harness fixes it so a run is deterministic). */
  now?: () => Date;
  timeZone?: string;
}

let current: PrintContext | null = null;

export const setPrintContext = (context: PrintContext | null) => {
  current = context;
};

export const getPrintContext = (): PrintContext | null => current;
