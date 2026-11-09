import { createContext, useContext, type PropsWithChildren } from 'react';
import { Text as PdfText, type TextProps } from '@react-pdf/renderer';
import { shapeChildren } from './arabicText';

/**
 * 062 FR-006: the one right-to-left mechanism for paragraphs. react-pdf does not pass `direction` from the page down to its text (a paragraph of an Arabic page is laid out left to
 * right unless the paragraph says otherwise: "35 سنة" came out as "سنة 35", a dose line carried its first number to the far end). `ReportDocument` provides the document's
 * direction and every `Text` of a report reads it, so a paragraph is laid out in the document's direction without each call site repeating it.
 */
const RtlContext = createContext(false);

export const RtlProvider = RtlContext.Provider;

/** The paragraph of a report: the document's direction (see above) and the Arabic text fixes (`arabicText.ts`). */
export const Text = ({ style, children, ...props }: PropsWithChildren<TextProps>) => {
  const rtl = useContext(RtlContext);
  // react-pdf flattens a nested style array, whatever the caller passed
  return (
    <PdfText {...props} style={(rtl ? [{ direction: 'rtl' }, style] : style) as never}>
      {shapeChildren(children)}
    </PdfText>
  );
};

/** For the documents that set the direction of each block themselves (the 80 mm ticket, the visit documents): react-pdf's `Text` with the Arabic text fixes only. */
export const ShapedText = ({ children, ...props }: PropsWithChildren<TextProps>) => <PdfText {...props}>{shapeChildren(children)}</PdfText>;
