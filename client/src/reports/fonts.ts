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
