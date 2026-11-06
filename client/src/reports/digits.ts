/**
 * 062 FR-003: one digit system per document. In an Arabic document the numbers are Arabic-Indic (as the money, the dates and the footer already are); an identifier keeps its
 * Western digits so it can be read, copied and matched: a token with a Latin letter (INV-2026-00042, P-00001, LIC-77, AUTH-4821) or a run of nine or more digits (tax number,
 * phone, national ID). Anything else - a quantity, a room, a percentage, a time, a count - follows the document language. English documents are returned as they are.
 */
const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const LONG_NUMBER = /\d{9,}/;

export const localDigits = (text: string, rtl: boolean): string => {
  if (!rtl || !/\d/.test(text)) return text;
  return text
    .replace(/\S+/g, (token) =>
      /[A-Za-z]/.test(token) || LONG_NUMBER.test(token) ? token : token.replace(/\d/g, (digit) => ARABIC_INDIC[Number(digit)])
    )
    .replace(/(?<=[٠-٩])\.(?=[٠-٩])/g, '٫');
};
