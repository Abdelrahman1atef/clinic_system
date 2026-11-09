/**
 * 062 FR-003: one digit system per document. In an Arabic document the numbers a report prints (counts, quantities, percentages, times, row numbers) are Arabic-Indic, as the
 * money, the dates and the footer already are. This is OPT-IN, per field: a call site passes a string it knows is a number. Nothing is converted by guessing from its shape, so
 * free text (a note, a complaint, a dose, an address), a name and an identifier (invoice, file, phone, national ID, tooth code, licence) are printed as they were written. A
 * string with any Latin letter in it is returned whole (a mixed line like "Amoxicillin 500 mg" is never half converted). English documents are returned as they are.
 */
const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const LATIN_LETTER = /[A-Za-z]/;

export const localDigits = (text: string, rtl: boolean): string => {
  if (!rtl || !/\d/.test(text) || LATIN_LETTER.test(text)) return text;
  return text.replace(/\d/g, (digit) => ARABIC_INDIC[Number(digit)]).replace(/(?<=[٠-٩])\.(?=[٠-٩])/g, '٫');
};

/**
 * An identifier set inside an Arabic line, marked by its field: wrapped in left-to-right marks, so its digits and signs keep their order ("+966 50 123 4567" is not turned
 * around by the right-to-left run it sits in). The marks are U+200E, which Cairo draws as nothing; the isolate characters U+2066/U+2069 have no glyph in it and print as
 * stray letters, so they are never used. English text is returned as it is.
 */
export const ident = (value: string, rtl: boolean): string => (rtl && value ? `‎${value}‎` : value);

/** An address (or any verbatim line) with no Arabic letters (the Arabic comma is not one), kept as one left-to-right run inside an Arabic line, so its numbers keep their place ("1234, King Fahd Road, ... 12211"); text with Arabic letters is left to the paragraph. */
export const verbatim = (value: string, rtl: boolean): string => (/[ء-يٱ-ۓ]/.test(value) ? value : ident(value, rtl));

/** The digits of a label that is not a number - a row or table number "1.1", a version - in the document's numerals, the dot left as a plain separator (`localDigits` would read it as a decimal point). */
export const localNumerals = (text: string, rtl: boolean): string => (rtl ? text.replace(/\d/g, (digit) => ARABIC_INDIC[Number(digit)]) : text);
