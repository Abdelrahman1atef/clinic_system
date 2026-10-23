import type { TextSuggestionLanguage } from '../../api/text-suggestions';

/** Where the user's cursor (or selection) was in the field. */
export interface TextSelection {
  start: number;
  end: number;
}

export interface Inserted {
  value: string;
  /** Just after the inserted text — where the next suggestion goes. */
  caret: number;
}

/** A letter or a digit in any script: the inserted text needs a space before it. */
const WORD_START = /^[\p{L}\p{N}]/u;

/**
 * 040 (MVP v1.36 §3 S5): an empty field takes the text itself; a cursor (or selection) the user placed inside the text
 * takes it there, with a space where words would otherwise touch; otherwise it goes on a new line after the text.
 * `null` when the result would be longer than the field allows — nothing is inserted then.
 */
export const insertText = (current: string, text: string, selection: TextSelection | null, maxLength?: number): Inserted | null => {
  let result: Inserted;
  if (current.trim() === '') {
    result = { value: text, caret: text.length };
  } else if (selection && (selection.end > selection.start || selection.start < current.length)) {
    const before = current.slice(0, selection.start);
    const after = current.slice(selection.end);
    const head = before === '' || /\s$/.test(before) ? before : `${before} `;
    const tail = WORD_START.test(after) ? ` ${after}` : after;
    result = { value: `${head}${text}${tail}`, caret: head.length + text.length };
  } else {
    const value = `${current.replace(/\s+$/, '')}\n${text}`;
    result = { value, caret: value.length };
  }
  return maxLength !== undefined && result.value.length > maxLength ? null : result;
};

/** S6: the title of *Save as my suggestion* — the first line that has text, at most 80 characters. */
export const firstLine = (text: string): string => (text.split('\n').map((line) => line.trim()).find(Boolean) ?? '').slice(0, 80);

/** S6: Arabic letters → `ar`, anything else → `en`. */
export const guessLanguage = (text: string): TextSuggestionLanguage => (/[؀-ۿ]/.test(text) ? 'ar' : 'en');
