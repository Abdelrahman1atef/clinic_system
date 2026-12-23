import { PRINT } from './printStandard';

/**
 * The room a page leaves under its content for the footer (added to the page's own bottom padding).
 *
 * It lives here rather than in `PageFooter.tsx` so a module that only needs the number - `pdf.ts`, which measures the room left on a page - does not import
 * the footer's react-pdf styles with it. `PageFooter.tsx` re-exports it, so every existing importer keeps its import.
 */
export const FOOTER_ROOM = PRINT.footer.room;
