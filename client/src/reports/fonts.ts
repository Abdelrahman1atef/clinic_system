import { Font } from '@react-pdf/renderer';

/**
 * 021 US13 (research R27) — registers the self-hosted Cairo TTFs (client/public/fonts/cairo/, OFL)
 * with react-pdf so printed/saved reports shape Arabic correctly. Imported only from report files,
 * which are themselves loaded with a dynamic `import()` (lazy chunk) — never on the main bundle.
 */
let registered = false;

export const FONT_FAMILY = 'Cairo';

export const registerReportFonts = () => {
  if (registered) return;
  registered = true;
  Font.register({
    family: FONT_FAMILY,
    fonts: [
      { src: '/fonts/cairo/Cairo-Regular.ttf', fontWeight: 400 },
      { src: '/fonts/cairo/Cairo-Medium.ttf', fontWeight: 500 },
      { src: '/fonts/cairo/Cairo-SemiBold.ttf', fontWeight: 600 },
      { src: '/fonts/cairo/Cairo-Bold.ttf', fontWeight: 700 },
    ],
  });
  // react-pdf issue #3406: Arabic presentation-form ligatures need hyphenation disabled, otherwise
  // the layout engine can split a word mid-ligature.
  Font.registerHyphenationCallback((word) => [word]);
};

/**
 * 062 A8 / FR-070 — react-pdf parses each registered font once and keeps it; the glyph-to-text map of a finished document leaks into the next document built with
 * that same parsed font, so the same Arabic page lost different letters depending on what was printed before it: from the PDF text (copy, search, screen readers) and, in some documents, from the printed page itself (the first letter of a word).
 * `resetReportFonts` reaches into react-pdf's internals (fontFamilies → sources → data / loadResultPromise); `test/reports/resetReportFonts.test.ts` fails if an upgrade renames them, so the bug cannot come back silently.
 * Dropping the parsed font makes the next document load it again (a cached same-origin file), so every document starts from the same state. Only
 * `renderPdfBlob` calls this, and only while no other build is running (builds are queued there): clearing a font another build is reading would be a new bug.
 */
export const resetReportFonts = () => {
  const sources = (Font as unknown as { fontFamilies?: Record<string, { sources?: Array<{ data: unknown; loadResultPromise: unknown }> }> }).fontFamilies?.[FONT_FAMILY]?.sources;
  for (const source of sources ?? []) {
    source.data = null;
    source.loadResultPromise = null;
  }
};
