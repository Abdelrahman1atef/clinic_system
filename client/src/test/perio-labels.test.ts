import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';

/**
 * Live walk 2026-10-20: the assessment card showed the API's rule codes (`P19.extent`) and could not say what input was
 * missing. Every rule and every missing-input name the server's assessment can send (`shared/perio-assessment.ts`) needs
 * a sentence in both languages.
 */
const SOURCE = path.resolve(__dirname, '../../../server/src/shared/perio-assessment.ts');

describe('periodontal assessment labels', () => {
  it.skipIf(!fs.existsSync(SOURCE))('says every rule and every missing input in English and Arabic', () => {
    const source = fs.readFileSync(SOURCE, 'utf8');
    const rules = [...new Set([...source.matchAll(/rule: 'P19\.([a-z_]+)'/g)].map((m) => m[1]))];
    const missing = [...new Set([...source.matchAll(/issing\.push\('([a-z_]+)'\)/g)].map((m) => m[1]))];
    expect(rules.length).toBeGreaterThan(10);
    expect(missing.length).toBeGreaterThan(2);
    const absent: string[] = [];
    for (const [locale, catalogue] of [['en', en], ['ar', ar]] as const) {
      const a = (catalogue as { perio: { assessment: Record<string, unknown> & { rules: Record<string, string> } } }).perio.assessment;
      for (const r of rules) if (!a.rules?.[r]) absent.push(`${locale}: rules.${r}`);
      for (const m of missing) if (!a[`missing_${m}`]) absent.push(`${locale}: missing_${m}`);
    }
    expect(absent).toEqual([]);
  });
});
