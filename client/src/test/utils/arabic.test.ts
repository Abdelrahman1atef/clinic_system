import { describe, it, expect } from 'vitest';
import { foldSearchText } from '../../utils/arabic';

/** 017 research R5 / T005 — the same table is asserted by server/tests/shared/arabic.test.ts. */
const CASES: Array<[string, string, string]> = [
  ['alef with hamza above', 'أسنان', 'اسنان'],
  ['alef with hamza below', 'إسنان', 'اسنان'],
  ['alef with madda', 'آلام', 'الام'],
  ['alef wasla', 'ٱلله', 'الله'],
  ['teh marbuta', 'تسوّس اللثة', 'تسوس اللثه'],
  ['alef maksura', 'مستشفى', 'مستشفي'],
  ['waw with hamza', 'مؤلم', 'مولم'],
  ['yeh with hamza', 'شائع', 'شايع'],
  ['diacritics', 'التِهَابُ اللُبّ', 'التهاب اللب'],
  ['dagger alef', 'هٰذا', 'هذا'],
  ['tatweel', 'تســوس', 'تسوس'],
  ['Arabic-Indic digits', 'ك٠٢.٥٢', 'ك02.52'],
  ['lower-casing', 'K02.1 Pulpitis', 'k02.1 pulpitis'],
  ['whitespace collapse', '  التهاب \t  اللب\n ', 'التهاب اللب'],
  ['empty', '', ''],
];

describe('foldSearchText', () => {
  it.each(CASES)('%s', (_name, input, expected) => {
    expect(foldSearchText(input)).toBe(expected);
  });

  it('makes every alef form and the diacritised spelling equal', () => {
    const folded = ['أسنان', 'اسنان', 'إسنان', 'أَسْنَان'].map(foldSearchText);
    expect(new Set(folded).size).toBe(1);
  });
});
