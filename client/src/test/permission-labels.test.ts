import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';

/**
 * Live walk 2026-10-20: the roles screen showed `resources.subscription`, `resources.support_access`, `resources.plan`,
 * `resources.clinical_data` and `actions.manage` / `actions.export…` as raw keys — permissions added by later features
 * never got a label. Every resource and action of the server's catalogue (spec §20, `config/permissions.ts`) needs one in
 * both languages.
 */
const CATALOGUE = path.resolve(__dirname, '../../../server/src/config/permissions.ts');

describe('permission labels', () => {
  it.skipIf(!fs.existsSync(CATALOGUE))('names every resource and action of the permission catalogue in English and Arabic', () => {
    const source = fs.readFileSync(CATALOGUE, 'utf8');
    const pairs = [...source.matchAll(/row\('([a-z_]+)',\s*'([a-z_]+)'/g)].map((m) => [m[1], m[2]] as const);
    expect(pairs.length).toBeGreaterThan(40);
    const missing: string[] = [];
    for (const [locale, catalogue] of [['en', en], ['ar', ar]] as const) {
      const c = catalogue as { resources: Record<string, string>; actions: Record<string, string> };
      for (const [resource, action] of pairs) {
        if (!c.resources?.[resource]) missing.push(`${locale}: resources.${resource}`);
        if (!c.actions?.[action]) missing.push(`${locale}: actions.${action}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
