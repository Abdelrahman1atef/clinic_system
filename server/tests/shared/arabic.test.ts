import { foldSearchText } from '../../src/shared/arabic';

/** Same cases as client/src/test/utils/arabic.test.ts — the two folds must agree. */
const CASES: Array<[string, string, string]> = [
  ['alef with hamza above', 'أسنان', 'اسنان'],
  ['alef with hamza below', 'إسنان', 'اسنان'],
  ['alef with madda', 'آلام', 'الام'],
  ['alef wasla', 'ٱلله', 'الله'],
  ['ta marbuta → ha', 'لثة', 'لثه'],
  ['alef maqsura → ya', 'مستشفى', 'مستشفي'],
  ['hamza on waw → waw', 'مؤلم', 'مولم'],
  ['hamza on ya → ya', 'شائع', 'شايع'],
  ['fatha/damma/kasra/shadda/sukun', 'التِّهَابُ اللُّبِّ', 'التهاب اللب'],
  ['superscript alef U+0670', 'هٰذا', 'هذا'],
  ['tatweel', 'تســوس', 'تسوس'],
  ['Arabic-Indic digits', 'K٠٢.١', 'k02.1'],
  ['Eastern Arabic-Indic digits', '۳۶', '36'],
  ['lower-casing', 'PULPITIS K02.1', 'pulpitis k02.1'],
  ['whitespace collapse and trim', '  caries \t  decay\n', 'caries decay'],
  ['empty', '', ''],
];

describe('foldSearchText', () => {
  it.each(CASES)('%s', (_label, input, expected) => {
    expect(foldSearchText(input)).toBe(expected);
  });

  it('makes every alef form match', () => {
    expect(new Set(['أسنان', 'اسنان', 'إسنان'].map(foldSearchText)).size).toBe(1);
  });

  it('is idempotent', () => {
    for (const [, input] of CASES) {
      const once = foldSearchText(input);
      expect(foldSearchText(once)).toBe(once);
    }
  });
});
