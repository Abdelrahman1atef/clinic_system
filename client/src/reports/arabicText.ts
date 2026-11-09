/**
 * 062 FR-072 (Amendment A8, finding 2): react-pdf draws no space before the word "في" in Arabic text set with Cairo ("تسوس في" came out as "تسوسفي"). A double space or a right-to-left
 * mark keeps the space; a no-break space does not. The fix lives here once, applied by the shared text components (`Text` / `ShapedText` in RtlText.tsx and the page footer), not per report:
 * a right-to-left mark (U+200F, drawn as nothing like the left-to-right mark - the isolate characters U+2066/U+2069 have no glyph in Cairo and print as stray letters) is put on each side of
 * the space that precedes a stand-alone "في". The harness's `spaces` check reads the page back to prove it.
 */
const RLM = '‏';

/** A space after an Arabic letter and before the whole word "في" (not a longer word that starts with it). */
const SPACE_BEFORE_FI = /(?<=[ء-ي]) (?=في(?![ء-ي]))/g;

export const keepSpaceBeforeFi = (text: string): string => text.replace(SPACE_BEFORE_FI, `${RLM} ${RLM}`);

/** Applies `keepSpaceBeforeFi` to the strings of a React children value (a string, or an array of children); anything else is left as it is. */
export const shapeChildren = <T>(children: T): T => {
  if (typeof children === 'string') return keepSpaceBeforeFi(children) as T;
  if (Array.isArray(children)) return children.map((child) => shapeChildren(child)) as T;
  return children;
};
