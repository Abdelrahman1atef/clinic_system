import type { ReactElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import { resetReportFonts } from './fonts';
import { clearLayout, measuredLayout, setFootGap, setMeasuring } from './paperFit';
import { loadReportFonts } from './textWidth';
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
 * #464: the foot of a document closes the foot of its LAST page, never page 1. The room left on that page is read from a first build (react-pdf reports the laid-out
 * tree through the document's `onRender`), and the document is then built a second time at the SAME paper with a spacer of exactly that height, so the foot lands
 * where a foot belongs. The second build decides nothing but where the foot goes: the paper size is the document's own, in both builds, always.
 *
 * Both builds are inside the queue, so the measurement of one document can never be read by another.
 */
const build = async (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  clearLayout();
  resetReportFonts();
  // #650: the faces are parsed before the document is laid out, so a report that measures a text while it builds (the ticket's rows) reads the metrics
  // the layout is about to use. react-pdf loads them a moment later anyway, on the first text it lays out: this only moves that load in front of the build.
  await loadReportFonts();
  setMeasuring(true);
  const measured = await pdf(doc).toBlob();
  setMeasuring(false);
  const layout = measuredLayout();
  if (!layout || layout.contentBottom <= 0 || layout.pageHeight <= 0) return measured;
  // the room between the last thing the document draws and the foot of the paper it was laid out on
  const gap = Math.floor(layout.pageHeight - PRINT.margin - FOOTER_ROOM - layout.contentBottom);
  if (gap <= 0) return measured;
  setFootGap(gap);
  resetReportFonts();
  await loadReportFonts();
  try {
    const closed = await pdf(doc).toBlob();
    const after = measuredLayout();
    // the second build must hold the same pages and must actually have moved the foot down; anything else keeps the measured build
    return after && after.pages === layout.pages && after.contentBottom > layout.contentBottom ? closed : measured;
  } finally {
    setFootGap(null);
  }
};

export const renderPdfBlob = (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  const run = tail.then(() => build(doc));
  tail = run.catch(() => undefined);
  return run;
};
