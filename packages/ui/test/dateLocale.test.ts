import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dateLocale } from '../src/dateLocale';
import { checkGregorianDates } from '../test-kit/arch-checks';

/** Audit 2026-10-19 (A13-03): Arabic dates are Gregorian — never Saudi Arabia's default (Umm al-Qura) calendar. */
describe('dateLocale', () => {
  it('pins the Gregorian calendar in Arabic and reads day-month-year in English', () => {
    expect(dateLocale('ar')).toBe('ar-SA-u-ca-gregory');
    expect(dateLocale('ar-SA')).toBe('ar-SA-u-ca-gregory');
    expect(dateLocale('en')).toBe('en-GB');
    expect(new Intl.DateTimeFormat(dateLocale('ar')).resolvedOptions().calendar).toBe('gregory');
    // 20 October 2026 stays 2026, in Arabic-Indic digits (an Umm al-Qura date would read 1448).
    const year = new Intl.DateTimeFormat(dateLocale('ar'), { year: 'numeric', timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2026, 9, 20))).find((part) => part.type === 'year');
    expect(year?.value).toBe('٢٠٢٦');
  });
});

describe('checkGregorianDates', () => {
  let root: string | null = null;
  afterEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
    root = null;
  });

  const fixture = (files: Record<string, string>) => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'gregorian-'));
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), text);
    }
    return root;
  };

  it('flags a bare ar-SA date locale — inline or through a variable — and a date in the browser locale', () => {
    const dir = fixture({
      'a.ts': "export const day = (iso: string, arabic: boolean) => new Date(iso).toLocaleDateString(arabic ? 'ar-SA' : 'en-GB');",
      'b.tsx': "const locale = lang === 'ar' ? 'ar-SA' : 'en-GB';\nexport const when = (d: Date) => d.toLocaleString(locale);",
      'c.ts': 'export const f = (d: Date) => d.toLocaleDateString();\nexport const g = (iso: string) => new Date(iso).toLocaleString();',
    });
    expect(checkGregorianDates(dir).offenders.sort()).toEqual(['a.ts:1', 'b.tsx:1', 'c.ts:1', 'c.ts:2']);
  });

  it('leaves numbers, comments, test folders and files without dates alone', () => {
    const dir = fixture({
      'ok.ts': [
        "import { dateLocale } from '@clinic/ui/date-locale';",
        '// a bare `ar-SA` would take the Hijri calendar',
        "export const pct = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', { style: 'percent' }).format(n);",
        'export const day = (d: Date, lang: string) => d.toLocaleDateString(dateLocale(lang));',
      ].join('\n'),
      'speech.ts': "export const BCP47 = { en: 'en-US', ar: 'ar-SA' };",
      'test/fixture.ts': "export const x = new Date().toLocaleDateString('ar-SA');",
    });
    const result = checkGregorianDates(dir);
    expect(result.scanned).toBe(2);
    expect(result.offenders).toEqual([]);
  });
});
