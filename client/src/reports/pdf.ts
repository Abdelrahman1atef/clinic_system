import type { ReactElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import { resetReportFonts } from './fonts';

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

export const renderPdfBlob = (doc: ReactElement<DocumentProps>): Promise<Blob> => {
  const run = tail.then(() => {
    resetReportFonts();
    return pdf(doc).toBlob();
  });
  tail = run.catch(() => undefined);
  return run;
};
