import type { ReactElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import { resetReportFonts } from './fonts';
import { clearLayout, measuredLayout, requestHeight, setFootGap, setMeasuring } from './paperFit';
import { PRINT } from './printStandard';
import { FOOTER_ROOM } from './PageFooter';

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
 * #464: a document that fits one sheet is built twice - once to measure the height of its content (react-pdf reports the laid-out tree through the
 * document's `onRender`), once at that height. A document that overflows, or a build whose layout cannot be read, keeps its paper size and is built once.
 * Both builds are inside the queue, so the measurement of one document can never be read by another.
 */
const build = async (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  clearLayout();
  resetReportFonts();
  setMeasuring(true);
  const first = await pdf(doc).toBlob();
  setMeasuring(false);
  const layout = measuredLayout();
  if (!layout || layout.contentBottom <= 0) return first;
  const height = Math.ceil(layout.contentBottom + PRINT.margin + FOOTER_ROOM);
  let page: Blob = first;
  if (layout.pages === 1 && height < PRINT.a4.height - 1) {
    requestHeight(height);
    resetReportFonts();
    try {
      page = await pdf(doc).toBlob();
      // the fitted page must hold the whole document: if it spilled onto a second page the measurement was a hair short, and the paper is the safe answer
      const fitted = measuredLayout();
      if (fitted && fitted.pages === 1) return page;
    } finally {
      requestHeight(null);
    }
    page = first;
  }
  // the document fills its paper: its foot is pushed to the foot of the LAST page by a spacer exactly as tall as the room left on it, so the clinic
  // identity closes the document once - never repeated on page 1. The layout of the build we are about to pin is the one that counts.
  const spread = measuredLayout();
  if (!spread || spread.pages < 2) return page;
  const paper = spread.pageHeight > 0 ? spread.pageHeight : PRINT.a4.height;
  const gap = Math.floor(paper - PRINT.margin - FOOTER_ROOM - spread.contentBottom);
  if (gap <= 0 || gap > 400) return page;
  setFootGap(gap);
  resetReportFonts();
  try {
    const pinned = await pdf(doc).toBlob();
    const after = measuredLayout();
    return after && after.pages === spread.pages && after.contentBottom > spread.contentBottom ? pinned : page;
  } finally {
    setFootGap(null);
  }
};


export const renderPdfBlob = (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  const run = tail.then(() => build(doc));
  tail = run.catch(() => undefined);
  return run;
};
