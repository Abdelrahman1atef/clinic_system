import { describe, it, expect } from 'vitest';
import { firstLine, guessLanguage, insertText } from '../../../components/text-suggestions/insertText';

/** 040 (MVP v1.36 §3 S5, S6): where a suggestion goes in the field, and the defaults of *Save as my suggestion*. */
describe('insertText', () => {
  it('fills an empty (or blank) field with the text itself', () => {
    expect(insertText('', 'Pain on chewing.', null)).toEqual({ value: 'Pain on chewing.', caret: 16 });
    expect(insertText('  \n ', 'Pain on chewing.', { start: 0, end: 0 })).toEqual({ value: 'Pain on chewing.', caret: 16 });
  });

  it('adds the text on a new line when the cursor is not inside the text', () => {
    expect(insertText('Toothache.', 'Pain on chewing.', null)).toEqual({ value: 'Toothache.\nPain on chewing.', caret: 27 });
    // A cursor at the very end (after typing) is "not inside"; trailing blank lines are folded into one break.
    expect(insertText('Toothache.\n\n', 'Swelling.', { start: 12, end: 12 })).toEqual({ value: 'Toothache.\nSwelling.', caret: 20 });
  });

  it('goes in at the cursor, with a space on each side where the words would otherwise touch', () => {
    expect(insertText('Toothache. Swelling.', 'Pain on chewing.', { start: 11, end: 11 })).toEqual({ value: 'Toothache. Pain on chewing. Swelling.', caret: 27 });
    expect(insertText('AB', 'x', { start: 1, end: 1 })).toEqual({ value: 'A x B', caret: 3 });
    expect(insertText('A\nB', 'x', { start: 2, end: 2 })).toEqual({ value: 'A\nx B', caret: 3 });
  });

  it('replaces a selection', () => {
    expect(insertText('Pain for one week.', 'two days', { start: 9, end: 17 })).toEqual({ value: 'Pain for two days.', caret: 17 });
    // A selection that reaches the end is replaced too (not appended).
    expect(insertText('Pain for one week', 'two days', { start: 9, end: 17 })).toEqual({ value: 'Pain for two days', caret: 17 });
  });

  it('refuses a result longer than the field allows', () => {
    expect(insertText('12345', 'abcdef', null, 10)).toBeNull();
    expect(insertText('1234', 'abcd', null, 9)).toEqual({ value: '1234\nabcd', caret: 9 });
  });
});

describe('Save as my suggestion defaults', () => {
  it('takes the first non-empty line, at most 80 characters, as the title', () => {
    expect(firstLine('\n  Pain on chewing  \nSecond line')).toBe('Pain on chewing');
    expect(firstLine('x'.repeat(100))).toHaveLength(80);
    expect(firstLine('   ')).toBe('');
  });

  it('guesses Arabic from Arabic letters, English otherwise', () => {
    expect(guessLanguage('ألم عند المضغ')).toBe('ar');
    expect(guessLanguage('Pain on chewing — 3 days')).toBe('en');
  });
});
