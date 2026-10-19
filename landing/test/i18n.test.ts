import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { ar } from '../src/i18n/ar';
import { fill, switchPath } from '../src/i18n';

/** 031 (FR-024): every English key has an Arabic twin and the reverse, with no empty text. */
const keys = (o: object, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [`${prefix}${k}`] : keys(v as object, `${prefix}${k}.`)));
const values = (o: object): string[] => Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : values(v as object)));

describe('site dictionaries', () => {
  it('have the same keys in both languages', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
  });

  it('have no empty text and the same placeholders per key', () => {
    expect(values(en).every((v) => v.trim().length > 0)).toBe(true);
    expect(values(ar).every((v) => v.trim().length > 0)).toBe(true);
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const get = (o: object, key: string) => key.split('.').reduce<unknown>((a, p) => (a as Record<string, unknown>)[p], o) as string;
    for (const key of keys(en)) expect({ key, p: placeholders(get(ar, key)) }).toEqual({ key, p: placeholders(get(en, key)) });
  });

  it('fills placeholders and the brand', () => {
    expect(fill('Hi {name} · {brand}', 'en', { name: 'Dina' })).toBe('Hi Dina · Clinic System');
    expect(fill('{brand}', 'ar')).toBe('نظام العيادة');
  });

  it('switches page paths between languages', () => {
    expect(switchPath('/', 'ar')).toBe('/en/');
    expect(switchPath('/pricing/', 'ar')).toBe('/en/pricing/');
    expect(switchPath('/en/pricing/', 'en')).toBe('/pricing/');
    expect(switchPath('/en/', 'en')).toBe('/');
  });
});
