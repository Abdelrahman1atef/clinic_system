import { describe, expect, it } from 'vitest';
import { keepSpaceBeforeFi, shapeChildren } from '../../reports/arabicText';

describe('keepSpaceBeforeFi (062 FR-072)', () => {
  it('doubles the space before a stand-alone "في" (a double space is what keeps it on the page)', () => {
    expect(keepSpaceBeforeFi('تسوس في الضرس')).toBe('تسوس  في الضرس');
  });

  it('leaves a word that merely starts with "في", other spaces and non-Arabic text alone', () => {
    expect(keepSpaceBeforeFi('ألم فيزيائي في الفك')).toBe('ألم فيزيائي  في الفك');
    expect(keepSpaceBeforeFi('Pain in the jaw')).toBe('Pain in the jaw');
    expect(keepSpaceBeforeFi('2026 في')).toBe('2026 في');
  });

  it('handles every occurrence and the end of the text', () => {
    expect(keepSpaceBeforeFi('ألم في الفك وتورم في')).toBe('ألم  في الفك وتورم  في');
  });

  it('shapeChildren maps strings in arrays and leaves elements and numbers alone', () => {
    const element = { type: 'x' };
    expect(shapeChildren(['ألم في', element, 3])).toEqual(['ألم  في', element, 3]);
    expect(shapeChildren('ألم في')).toBe('ألم  في');
  });
});
