import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as service from '../../src/modules/device/device.service';

const repositoryRoot = path.resolve(__dirname, '../../..');
const englishDigits = /\b(\d+)[ \t]*-?[ \t]*minutes?\b/gi;
const arabicDigits = /([0-9٠-٩]+)[ \t]*(?:دقيقة|دقائق|دقيقتان|دقيقتين)/gu;
const englishNumberWords: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const englishWordPattern = Object.keys(englishNumberWords).sort((a, b) => b.length - a.length).join('|');
const englishWordDuration = new RegExp(`\\b(${englishWordPattern}(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)\\s+minutes?\\b`, 'gi');
const arabicNumberWords: Record<string, number> = {
  صفر: 0,
  واحد: 1, واحدة: 1, واحدًا: 1, واحدا: 1,
  اثنان: 2, اثنتان: 2, اثنين: 2, اثنتين: 2,
  ثلاث: 3, ثلاثة: 3, ثلاثه: 3,
  أربع: 4, أربعة: 4, اربعة: 4,
  خمس: 5, خمسة: 5,
  ست: 6, ستة: 6,
  سبع: 7, سبعة: 7,
  ثمان: 8, ثماني: 8, ثمانية: 8, ثمانيه: 8,
  تسع: 9, تسعة: 9,
  عشر: 10, عشرة: 10,
  أحد: 1, احد: 1, إحدى: 1, احدى: 1,
  اثنا: 2, اثنتا: 2,
  أحدعشر: 11, احدعشر: 11, إحدىعشرة: 11, احدىعشرة: 11,
  اثناعشر: 12, اثنتاعشرة: 12,
  عشرون: 20, عشرين: 20,
  ثلاثون: 30, ثلاثين: 30,
  أربعون: 40, أربعين: 40, اربعون: 40, اربعين: 40,
  خمسون: 50, خمسين: 50,
  ستون: 60, ستين: 60,
  سبعون: 70, سبعين: 70,
  ثمانون: 80, ثمانين: 80,
  تسعون: 90, تسعين: 90,
};
const arabicWordPattern = Object.keys(arabicNumberWords).sort((a, b) => b.length - a.length).join('|');
const arabicWordDuration = new RegExp(`((?:${arabicWordPattern})(?:\\s+(?:و\\s*)?(?:${arabicWordPattern}))?)\\s+(?:دقيقة|دقائق|دقيقتان|دقيقتين)`, 'gu');
const durationCuePattern = /\b(?:minutes?|mins?|hours?|hrs?|seconds|secs?|days?|weeks?)\b|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+second\b|دقيقة|دقائق|دقيقتان|دقيقتين|ساعة|ساعات|ثانية|ثوان|يوم|أيام|اسبوع|أسبوع|أسابيع/giu;
const lifetimeCue = /\b(?:expir\w*|lasts?|lifetime|validity|valid|ttl)\b|\bfor\b.{0,40}\b(?:minutes?|mins?|hours?|hrs?|seconds|secs?|days?|weeks?)\b|\bfor\b.{0,24}\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+second\b|صلاحية|صلاحيته|ينتهي|لمدة/giu;
const dynamicMinutes = /\$\{(?:lifetime_minutes|service\.CODE_TTL_MS\s*\/\s*60_000)\}[ \t]+minutes?\b/gi;

const arabicDigitsToAscii = (value: string): string => value.replace(/[٠-٩]/gu, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));

const englishWordsToNumber = (phrase: string): number => {
  const words = phrase.toLowerCase().split(/[- ]/);
  const first = englishNumberWords[words[0]];
  return words.length === 1 ? first : first + englishNumberWords[words[1]];
};

const arabicWordsToNumber = (phrase: string): number => phrase.split(/\s+(?:و\s*)?/u).reduce((total, word) => total + arabicNumberWords[word], 0);

const minuteMentions = (text: string, configuredMinutes: number): { values: number[]; unsupported: string[] } => {
  const values: number[] = [];
  const parsedRanges: Array<[number, number]> = [];
  const record = (pattern: RegExp, parse: (match: RegExpExecArray) => number): void => {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      values.push(parse(match));
      parsedRanges.push([match.index, match.index + match[0].length]);
    }
  };

  record(englishDigits, (match) => Number(match[1]));
  record(arabicDigits, (match) => Number(arabicDigitsToAscii(match[1])));
  record(englishWordDuration, (match) => englishWordsToNumber(match[1]));
  record(arabicWordDuration, (match) => arabicWordsToNumber(match[1]));
  record(dynamicMinutes, () => configuredMinutes);

  const unsupported: string[] = [];
  durationCuePattern.lastIndex = 0;
  let cue: RegExpExecArray | null;
  while ((cue = durationCuePattern.exec(text)) !== null) {
    const cueRange: [number, number] = [cue.index, cue.index + cue[0].length];
    if (!parsedRanges.some(([start, end]) => cueRange[0] < end && cueRange[1] > start)) unsupported.push(cue[0]);
  }
  return { values, unsupported };
};

const copySearchPattern = 'pairing|الاقتران|اقتران|رمز الاقتران|رمز الربط|ربط الجهاز';

const repoLifetimeWindows = (): string[] => {
  // git grep searches every tracked, non-binary file in the working tree. There is intentionally no path allow-list.
  // The guard recognizes numeric and common English/Arabic cardinal minute forms. Any nearby time unit it cannot parse fails loudly.
  // It cannot detect a sentence that disappears outside the locale-key assertions, untracked files, binary/image copy, or clock notation such as 0:30.
  const paths = execFileSync('git', ['grep', '-I', '-l', '-z', '-i', '-E', copySearchPattern, '--'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  }).split('\0').filter(Boolean);
  return paths.flatMap((relativePath) => {
    const lines = fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8').split(/\r?\n/u);
    const isBoundary = (line: string): boolean => !line.trim()
      || /^\s*(?:[-*]\s+|\d+\.\s+|\|\s*|#{1,6}\s|\*\*\d{4}-\d{2}-\d{2}|["'][^"']+["']\s*:|LangString\b)/u.test(line);
    return lines.flatMap((_, index) => {
      let start = index;
      let end = index + 1;
      for (let offset = 1; offset <= 3; offset += 1) {
        const before = lines[index - offset];
        if (before === undefined || isBoundary(before)) break;
        start = index - offset;
      }
      for (let offset = 1; offset <= 3; offset += 1) {
        const after = lines[index + offset];
        if (after === undefined || isBoundary(after)) break;
        end = index + offset + 1;
      }
      const context = lines.slice(start, end).join('\n');
      lifetimeCue.lastIndex = 0;
      const relatedLifetime = new RegExp(copySearchPattern, 'iu').test(context) && lifetimeCue.test(context);
      durationCuePattern.lastIndex = 0;
      return relatedLifetime && durationCuePattern.test(context) ? [context] : [];
    });
  });
};

const localeLifetimeStrings = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(localeLifetimeStrings);
  if (!value || typeof value !== 'object') return [];

  return Object.entries(value).flatMap(([key, child]) => {
    const own = (key === 'pairing_no_code' || key === 'pairing_once') && typeof child === 'string' ? [child] : [];
    return [...own, ...localeLifetimeStrings(child)];
  });
};

describe('device-code lifetime copy', () => {
  const configuredMinutes = service.CODE_TTL_MS / 60_000;

  it('reads numeric and word-form durations in English and Arabic', () => {
    expect(minuteMentions('pair' + 'ing code lasts ' + 'ten' + ' minutes', configuredMinutes).values).toEqual([10]);
    expect(minuteMentions('pair' + 'ing code lasts ' + 'thirty' + ' minutes', configuredMinutes).values).toEqual([30]);
    expect(minuteMentions('الرمز صالح لعشر دقائق', configuredMinutes).values).toEqual([10]);
    expect(minuteMentions('الرمز صالح لثلاثين دقيقة', configuredMinutes).values).toEqual([30]);
    expect(minuteMentions('الرمز صالح لثلاث وعشرون دقيقة', configuredMinutes).values).toEqual([23]);
    expect(minuteMentions('pair' + 'ing code lasts ' + '30 min', configuredMinutes).unsupported).toEqual(['min']);
    expect(minuteMentions('pair' + 'ing code lasts ' + '1 second', configuredMinutes).unsupported).toEqual(['1 second']);
  });

  it('keeps every discovered literal duration in the repository aligned with the service TTL', () => {
    expect(Number.isSafeInteger(configuredMinutes)).toBe(true);

    const windows = repoLifetimeWindows();
    const mentions = windows.flatMap((window) => minuteMentions(window, configuredMinutes));
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions.every(({ values }) => values.every((minutes) => minutes === configuredMinutes))).toBe(true);
    expect(mentions.flatMap(({ unsupported }) => unsupported)).toEqual([]);

    for (const locale of ['en', 'ar']) {
      const json = JSON.parse(fs.readFileSync(path.join(repositoryRoot, `client/public/locales/${locale}/translation.json`), 'utf8')) as unknown;
      const strings = localeLifetimeStrings(json);
      expect(strings).toHaveLength(2);
      for (const copy of strings) {
        const result = minuteMentions(copy, configuredMinutes);
        expect(result.values).toEqual([configuredMinutes]);
        expect(result.unsupported).toEqual([]);
      }
    }
  });
});
