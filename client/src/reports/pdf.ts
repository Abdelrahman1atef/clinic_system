import type { ReactElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import { resetReportFonts } from './fonts';
import { clearLayout, measuredLayout, setFootGap, setMeasuring } from './paperFit';
import { PRINT } from './printStandard';
import { FOOTER_ROOM } from './footerRoom';

/**
 * Renders a react-pdf `<Document>` element to a Blob. `@react-pdf/renderer` is never imported from a
 * statically-reachable module — every caller (ReportMenu's `buildPdfBlob`) reaches this file only
 * through a dynamic `import('../reports/ChartReport')` etc., so the whole `reports/` group (this
 * file, fonts.ts, ReportDocument.tsx and the four report files) resolves to its own lazy chunk.
 *
 * 062 FR-070: builds run one at a time (a double click or a bulk print queues the second behind the first) and each starts from freshly loaded fonts, so the text of a
 * document never depends on what was built before it and one build never clears a font another is reading. A failed build does not stop the queue.
 */
let tail: Promise<unknown> = Promise.resolve();

/**
 * #464: the foot of a document that fills its paper is pushed to the foot of its LAST page, never repeated on page 1. The room left on that page is read from
 * the laid-out tree react-pdf reports through the document's `onRender`, and the document is then built again with a spacer of exactly that height. Both builds
 * are inside the queue, so the measurement of one document can never be read by another.
 *
 * The paper size is the document's own - A4 or A5. Nothing here changes the height of a page.
 */
const build = async (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  clearLayout();
  resetReportFonts();
  setMeasuring(true);
  const first = await pdf(doc).toBlob();
  setMeasuring(false);
  const layout = measuredLayout();
  if (!layout || layout.contentBottom <= 0) return first;
  // a one-page document has no page 2 to close at its foot, and a layout whose page height cannot be read keeps the foot where the content ends
  if (layout.pages < 2 || layout.pageHeight <= 0) return first;
  // the document fills its paper: its foot is pushed to the foot of the LAST page by a spacer exactly as tall as the room left on it, so the clinic
  // identity closes the document once - never repeated on page 1.
  const gap = Math.floor(layout.pageHeight - PRINT.margin - FOOTER_ROOM - layout.contentBottom);
  if (gap <= 0 || gap > 400) return first;
  setFootGap(gap);
  resetReportFonts();
  try {
    const pinned = await pdf(doc).toBlob();
    const after = measuredLayout();
    return after && after.pages === layout.pages && after.contentBottom > layout.contentBottom ? pinned : first;
  } finally {
    setFootGap(null);
  }
};


export const renderPdfBlob = (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  const run = tail.then(() => build(doc));
  tail = run.catch(() => undefined);
  return run;
};
