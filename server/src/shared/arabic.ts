/**
 * Arabic-insensitive search folding (017 research R5). The same table is mirrored in
 * `client/src/utils/arabic.ts` — keep the two in step (both are pinned by table-driven tests).
 */

const LETTER_MAP: Readonly<Record<string, string>> = {
  'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا',
  'ة': 'ه',
  'ى': 'ي', 'ئ': 'ي',
  'ؤ': 'و',
};

/** Combining marks U+064B–U+065F, superscript alef U+0670, and the tatweel U+0640. */
const STRIP = /[ً-ٰٟـ]/g;
const LETTERS = new RegExp(`[${Object.keys(LETTER_MAP).join('')}]`, 'g');
/** Arabic-Indic (U+0660–0669) and Eastern Arabic-Indic (U+06F0–06F9) digits. */
const DIGITS = /[٠-٩۰-۹]/g;

/** Lower-case, strip diacritics/tatweel, unify letter forms, ASCII digits, collapse whitespace. */
export const foldSearchText = (input: string): string =>
  input
    .toLocaleLowerCase('en')
    .replace(STRIP, '')
    .replace(LETTERS, (c) => LETTER_MAP[c])
    .replace(DIGITS, (d) => String(d.charCodeAt(0) & 0xf))
    .replace(/\s+/g, ' ')
    .trim();

/**
 * ASCII digits → Arabic-Indic (U+0660–0669), as the Arabic interface shows numbers (`Intl` with `ar`). For text the server
 * writes for the screen (023 notifications); messages to patients keep ASCII digits.
 */
export const arabicIndicDigits = (input: string): string => input.replace(/[0-9]/g, (d) => String.fromCharCode(0x0660 + Number(d)));
