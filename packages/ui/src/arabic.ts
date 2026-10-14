/**
 * 017 research R5: the same Arabic-insensitive folding the server applies to the catalogue's `search_text`
 * (server/src/shared/arabic.ts — keep the two in step). Search itself is always server-side; the client only uses it
 * to compare names, e.g. to mark a catalogue result that is already on the visit.
 */
const DIACRITICS = /[ً-ٰٟ]/g;
const TATWEEL = /ـ/g;
const LETTER_FORMS: Record<string, string> = {
  'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ة': 'ه', 'ى': 'ي', 'ؤ': 'و', 'ئ': 'ي',
};
const ARABIC_INDIC_ZERO = 0x0660;

export function foldSearchText(input: string): string {
  return input
    .toLocaleLowerCase('en')
    .replace(DIACRITICS, '')
    .replace(TATWEEL, '')
    .replace(/[أإآٱةىؤئ]/g, (c) => LETTER_FORMS[c])
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - ARABIC_INDIC_ZERO))
    .replace(/\s+/g, ' ')
    .trim();
}
