import { Font } from '@react-pdf/renderer';
import { FONT_FAMILY } from './fonts';

/**
 * #650: the width a text takes on the page, in points, measured with the font that prints it. react-pdf keeps the parsed face of every registered
 * family (`Font.getFont(...).data`) and places a text's glyphs from that face's own `layout()`, so this is the width the printed line really has -
 * the measure the layout engine itself works with, not a count of characters. `null` while the face is not loaded: a caller then decides nothing
 * from a guess (see `isStacked`).
 */
export const textWidth = (text: string, fontSize: number, fontWeight = 400): number | null => {
  const face = Font.getFont({ fontFamily: FONT_FAMILY, fontWeight, fontStyle: 'normal' }).data;
  if (!face) return null;
  return (face.layout(text).advanceWidth / face.unitsPerEm) * fontSize;
};

/** The two weights the reports print in: the regular text and the bold figures. */
export const REPORT_WEIGHTS = [400, 700];

/**
 * Parses the report faces before a document is laid out, so a report that measures a text while it builds (`TicketReport`'s rows) reads the same
 * metrics the layout is about to use. `renderPdfBlob` drops the parsed faces before every build (`resetReportFonts`), and react-pdf loads them a
 * moment later anyway, when it lays the first text out: this only moves that load in front of the build.
 */
export const loadReportFonts = async (weights: readonly number[] = REPORT_WEIGHTS): Promise<void> => {
  await Promise.all(weights.map((fontWeight) => Font.load({ fontFamily: FONT_FAMILY, fontWeight, fontStyle: 'normal' })));
};
