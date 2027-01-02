import * as fs from 'fs';
import * as path from 'path';
import * as service from '../../src/modules/device/device.service';

const repositoryRoot = path.resolve(__dirname, '../../..');
const englishDigits = /\b(\d+)[ \t]*-?[ \t]*minutes?\b/gi;
const arabicDigits = /([0-9٠-٩]+)[ \t]*(?:دقيقة|دقائق|دقيقتان|دقيقتين)/gu;
const arabicDigitsToAscii = (value: string): string => value.replace(/[٠-٩]/gu, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));

// English coverage is 1-60 plus 90 for the installer timeout. Zero, 61-89, and values above 90 are not decoded.
// A recognized but ambiguous word phrase is recorded as NaN and fails the allowlist check.
const englishUnits: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const englishNumberWords: Record<string, number> = {
  ...englishUnits,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90,
};
const englishWordToken = `(?:${Object.keys(englishNumberWords).sort((a, b) => b.length - a.length).join('|')})`;
const englishWordDuration = new RegExp(`\\b(${englishWordToken}(?:[- \\t]+${englishWordToken})*)[- \\t]+minutes?\\b`, 'gi');

// Arabic coverage is the listed standard spellings for 1-19, tens 20-60, and unit-plus-tens forms.
// Unlisted, dialectal, and diacritic variants, and values above 60, are not decoded; ambiguous recognized phrases fail closed.
const arabicNumberWords: Record<string, number> = {
  واحد: 1, واحدة: 1, واحدا: 1, واحدًا: 1, أحد: 1, احد: 1, إحدى: 1, احدى: 1,
  اثنان: 2, اثنتان: 2, اثنين: 2, اثنتين: 2, اثنا: 2, اثنتا: 2, اثني: 2, اثنتي: 2,
  ثلاث: 3, ثلاثة: 3, ثلاثه: 3,
  أربع: 4, أربعة: 4, اربعة: 4, اربع: 4,
  خمس: 5, خمسة: 5,
  ست: 6, ستة: 6,
  سبع: 7, سبعة: 7,
  ثمان: 8, ثماني: 8, ثمانية: 8, ثمانيه: 8,
  تسع: 9, تسعة: 9,
  عشر: 10, عشرة: 10,
  'عشرون': 20, 'عشرين': 20, 'ثلاثون': 30, 'ثلاثين': 30,
  'أربعون': 40, 'أربعين': 40, 'اربعون': 40, 'اربعين': 40,
  'خمسون': 50, 'خمسين': 50, 'ستون': 60, 'ستين': 60,
  أحدعشر: 11, احدعشر: 11, إحدىعشرة: 11, احدىعشرة: 11,
};
const arabicNumberPhrases: Record<string, number> = {
  'أحد عشر': 11, 'احد عشر': 11, 'إحدى عشرة': 11, 'احدى عشرة': 11,
  'اثنا عشر': 12, 'اثني عشر': 12, 'اثنتا عشرة': 12, 'اثنتي عشرة': 12,
  'ثلاثة عشر': 13, 'ثلاث عشرة': 13,
  'أربعة عشر': 14, 'أربع عشرة': 14, 'اربعة عشر': 14, 'اربع عشرة': 14,
  'خمسة عشر': 15, 'خمس عشرة': 15,
  'ستة عشر': 16, 'ست عشرة': 16,
  'سبعة عشر': 17, 'سبع عشرة': 17,
  'ثمانية عشر': 18, 'ثماني عشرة': 18,
  'تسعة عشر': 19, 'تسع عشرة': 19,
};
const arabicWordToken = `(?:${Object.keys(arabicNumberWords).sort((a, b) => b.length - a.length).join('|')})`;
const arabicWordDuration = new RegExp(
  `(^|[^\\u0600-\\u06FF])ل?(${arabicWordToken}(?:\\s+(?:و\\s*)?${arabicWordToken})*)[ \\t]+(?:دقيقة|دقائق|دقيقتان|دقيقتين)(?![\\u0600-\\u06FF])`,
  'gu',
);

const readRepoFile = (relativePath: string): string => fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');

const englishWordsToNumber = (phrase: string): number => {
  const words = phrase.toLowerCase().split(/[- \t]+/);
  if (words.length === 1) return englishNumberWords[words[0]] ?? Number.NaN;
  if (words.length === 2) {
    const tens = englishNumberWords[words[0]];
    const units = englishUnits[words[1]];
    if (tens >= 20 && tens <= 50 && tens % 10 === 0 && units) return tens + units;
  }
  return Number.NaN;
};

const arabicWordsToNumber = (phrase: string): number => {
  const normalized = phrase.replace(/\s+و\s*/gu, ' ').trim();
  const exact = arabicNumberPhrases[normalized] ?? arabicNumberWords[normalized];
  if (exact !== undefined) return exact;

  const words = normalized.split(/\s+/u);
  if (words.length === 2) {
    const units = arabicNumberWords[words[0]];
    const tens = arabicNumberWords[words[1]];
    if (units >= 1 && units <= 9 && tens >= 20 && tens <= 60 && tens % 10 === 0) return units + tens;
  }
  return Number.NaN;
};

const minuteMentions = (text: string): number[] => {
  const values: number[] = [];
  for (const match of text.matchAll(englishDigits)) values.push(Number(match[1]));
  for (const match of text.matchAll(arabicDigits)) values.push(Number(arabicDigitsToAscii(match[1])));
  for (const match of text.matchAll(englishWordDuration)) values.push(englishWordsToNumber(match[1]));
  for (const match of text.matchAll(arabicWordDuration)) values.push(arabicWordsToNumber(match[2]));
  return values;
};

const pairingLifetimeStrings = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(pairingLifetimeStrings);
  if (!value || typeof value !== 'object') return [];

  return Object.entries(value).flatMap(([key, child]) => {
    const own = (key === 'pairing_no_code' || key === 'pairing_once') && typeof child === 'string' ? [child] : [];
    return [...own, ...pairingLifetimeStrings(child)];
  });
};

describe('pairing-code lifetime copy', () => {
  const configuredMinutes = service.CODE_TTL_MS / 60_000;

  it('parses digit and word minute forms without dropping ambiguous number phrases', () => {
    expect(minuteMentions('pairing code 30 minutes')).toEqual([30]);
    expect(minuteMentions('pairing code ten minutes')).toEqual([10]);
    expect(minuteMentions('pairing code sixty minutes')).toEqual([60]);
    expect(minuteMentions('pairing code twenty-one minutes')).toEqual([21]);
    expect(minuteMentions('installer timeout ninety minutes')).toEqual([90]);
    expect(minuteMentions('الرمز ٣٠ دقيقة')).toEqual([30]);
    expect(minuteMentions('الرمز عشر دقائق')).toEqual([10]);
    expect(minuteMentions('الرمز عشرين دقيقة')).toEqual([20]);
    expect(minuteMentions('الرمز ثلاثين دقيقة')).toEqual([30]);
    expect(minuteMentions('الرمز ثلاثة وعشرين دقيقة')).toEqual([23]);
    expect(Number.isNaN(minuteMentions('pairing code twenty thirty minutes')[0])).toBe(true);
    expect(Number.isNaN(minuteMentions('الرمز ثلاثون عشرين دقيقة')[0])).toBe(true);
  });

  it('keeps every literal minute duration in the listed files within the explicit allowed values', () => {
    expect(Number.isSafeInteger(configuredMinutes)).toBe(true);

    // Files that state the pairing code's lifetime. Add any new place that states it here.
    const staticCopyPaths = [
      'client/src/api/devices.ts',
      'client/src/components/PairingCard.tsx',
      'client/src/test/components/PairingCard.test.tsx',
      'server/src/modules/device/device.service.ts',
      'server/src/modules/device/device.repository.ts',
      'server/src/shared/tenant-tables.ts',
      'server/tests/devices/pairing.test.ts',
      'desktop/installer/installer.nsh',
      'desktop/installer/setup-messages.nsh',
      'desktop/installer/join-host.ps1',
      'docs/operations/multi-device-proof.md',
      'specs/079-hybrid-local-first/work-packages/wp-25/tasks.md',
    ];

    const repositoryAudit = readRepoFile('server/src/modules/device/device.repository.ts');
    expect(repositoryAudit).toContain('for ${lifetime_minutes} minutes');

    const otherAllowedDurations = [
      { path: 'desktop/installer/installer.nsh', minutes: 5, reason: 'clinic-creation timeout' },
      { path: 'desktop/installer/installer.nsh', minutes: 90, reason: 'installer timeout' },
      { path: 'desktop/installer/setup-messages.nsh', minutes: 5, reason: 'clinic-creation timeout copy' },
    ] as const;

    const mentionsByPath = new Map<string, number[]>();
    const invalidMentions: string[] = [];
    for (const relativePath of staticCopyPaths) {
      const mentions = minuteMentions(readRepoFile(relativePath));
      mentionsByPath.set(relativePath, mentions);
      const allowed = new Set([configuredMinutes, ...otherAllowedDurations
        .filter((entry) => entry.path === relativePath)
        .map((entry) => entry.minutes)]);
      for (const minutes of mentions) {
        if (!allowed.has(minutes)) invalidMentions.push(`${relativePath}: ${Number.isNaN(minutes) ? 'ambiguous number word' : `${minutes} minutes`}`);
      }
    }
    if (![...mentionsByPath.values()].some((mentions) => mentions.includes(configuredMinutes))) {
      invalidMentions.push('no configured pairing-code TTL duration found in the listed files');
    }
    for (const exception of otherAllowedDurations) {
      if (!mentionsByPath.get(exception.path)?.includes(exception.minutes)) {
        invalidMentions.push(`${exception.path}: expected ${exception.minutes}-minute ${exception.reason} no longer appears`);
      }
    }
    // A file that carries an exception still has to state the pairing lifetime itself: the exception
    // covers the file's other durations, never the sentence this test exists for.
    for (const relativePath of new Set(otherAllowedDurations.map((entry) => entry.path))) {
      if (!mentionsByPath.get(relativePath)?.includes(configuredMinutes)) {
        invalidMentions.push(`${relativePath}: carries an allowed exception but states no ${configuredMinutes}-minute pairing-code duration`);
      }
    }
    // An exception covers a file's other durations, never a sentence about the pairing code: the
    // same value on a line that speaks about the code is the drift this test exists to catch.
    // The cue is deliberately broad - any line that names a code - so a false positive on a line
    // that mentions a code for an unrelated reason is expected and acceptable: the fix is to
    // narrow the cue, not to widen the exception.
    const pairingWord = /\b(pairing|code)\b|رمز/iu;
    for (const exception of otherAllowedDurations) {
      for (const line of readRepoFile(exception.path).split(/\r?\n/)) {
        if (!pairingWord.test(line)) continue;
        if (minuteMentions(line).includes(exception.minutes)) {
          invalidMentions.push(`${exception.path}: the ${exception.minutes}-minute ${exception.reason} value sits on a line that mentions the code`);
        }
      }
    }
    expect(invalidMentions).toEqual([]);

    const progressRegisterPairingLines = readRepoFile('specs/079-hybrid-local-first/progress-register.md')
      .split(/\r?\n/)
      .filter((line) => /pairing code/i.test(line));
    const progressRegisterMentions = progressRegisterPairingLines.flatMap(minuteMentions);
    expect(progressRegisterMentions.length).toBeGreaterThan(0);
    expect(progressRegisterMentions.every((minutes) => minutes === configuredMinutes)).toBe(true);

    for (const locale of ['en', 'ar']) {
      const json = JSON.parse(readRepoFile(`client/public/locales/${locale}/translation.json`)) as unknown;
      const strings = pairingLifetimeStrings(json);
      expect(strings).toHaveLength(2);
      for (const copy of strings) {
        expect(minuteMentions(copy)).toEqual([configuredMinutes]);
      }
    }
  });
});
