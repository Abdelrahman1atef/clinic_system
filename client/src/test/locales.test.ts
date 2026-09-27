import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';

const flatten = (obj: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]
  );

const srcDir = path.resolve(__dirname, '..');
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

describe('client locale catalogues (FR-019, FR-021)', () => {
  const enKeys = new Set(flatten(en));
  const arKeys = new Set(flatten(ar));

  it('has every English key in Arabic', () => {
    expect([...enKeys].filter((k) => !arKeys.has(k))).toEqual([]);
  });

  it('has every Arabic key in English', () => {
    expect([...arKeys].filter((k) => !enKeys.has(k))).toEqual([]);
  });

  it('has no empty strings', () => {
    const valueAt = (obj: unknown, dotted: string) =>
      dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), obj);
    const empty = [...flatten(en), ...flatten(ar)].filter((k) => {
      const e = valueAt(en, k);
      const a = valueAt(ar, k);
      return typeof e !== 'string' || !e.trim() || typeof a !== 'string' || !a.trim();
    });
    expect(empty).toEqual([]);
  });

  it('references only keys that exist (every literal t("…") in src)', () => {
    const missing: string[] = [];
    for (const file of walk(srcDir)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const m of content.matchAll(/\bt\(\s*['"]([a-z_]+\.[a-z_]+)['"]/g)) {
        if (!enKeys.has(m[1])) missing.push(`${path.relative(srcDir, file)} → ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('clinical terms (013 K3)', () => {
  it('names periodontitis (gum and bone disease) in Arabic, not gingivitis', () => {
    expect(ar.dental.condition_type.periodontitis).toBe('التهاب دواعم السن');
    expect(ar.dental.condition_type.periodontitis).not.toBe('التهاب اللثة');
  });
});
