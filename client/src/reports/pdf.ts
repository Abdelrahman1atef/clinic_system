import type { ReactElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';

/**
 * Renders a react-pdf `<Document>` element to a Blob. `@react-pdf/renderer` is never imported from a
 * statically-reachable module — every caller (ReportMenu's `buildPdfBlob`) reaches this file only
 * through a dynamic `import('../reports/ChartReport')` etc., so the whole `reports/` group (this
 * file, fonts.ts, ReportDocument.tsx and the four report files) resolves to its own lazy chunk.
 */
export const renderPdfBlob = async (doc: ReactElement<DocumentProps>): Promise<Blob> => pdf(doc).toBlob();
