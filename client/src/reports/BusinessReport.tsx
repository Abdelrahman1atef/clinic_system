import { renderPdfBlob } from './pdf';
import { BusinessReport, type BusinessReportProps } from './BusinessReportDocument';

export type { BusinessReportProps } from './BusinessReportDocument';

/**
 * 025 US7 (FR-036; research R9): a *Reports* tab as a PDF Blob — `buildBusinessReportBlob({ tab, data, filters,
 * organization, rtl, language, t })`. Reached only through a dynamic import (`PrintReportButton`), so `@react-pdf/renderer`
 * stays in the lazy report chunk.
 */
export const buildBusinessReportBlob = (props: BusinessReportProps) => renderPdfBlob(<BusinessReport {...props} />);
