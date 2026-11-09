/**
 * 062 FR-072 (Amendment A8, finding 2): react-pdf draws no space before the word "في" in Arabic text set with Cairo ("تسوس في" came out as "تسوسفي"). A double space keeps the space on the
 * page (checked on the rendered consent form, 2026-11-09); a right-to-left mark around the space kept it in the extracted text but NOT on the page, and a no-break space keeps neither.
 * The fix lives here once, applied by the shared text components (`Text` / `ShapedText` in RtlText.tsx and the page footer), not per report.
 */
/** A space after an Arabic letter and before the whole word "في" (not a longer word that starts with it). */
const SPACE_BEFORE_FI = /(?<=[ء-ي]) (?=في(?![ء-ي]))/g;

export const keepSpaceBeforeFi = (text: string): string => text.replace(SPACE_BEFORE_FI, '  ');

/** Applies `keepSpaceBeforeFi` to the strings of a React children value (a string, or an array of children); anything else is left as it is. */
export const shapeChildren = <T>(children: T): T => {
  if (typeof children === 'string') return keepSpaceBeforeFi(children) as T;
  if (Array.isArray(children)) return children.map((child) => shapeChildren(child)) as T;
  return children;
};
