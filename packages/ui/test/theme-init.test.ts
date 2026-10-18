import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveTheme, type ThemeChoice } from '../src/theme';

/** 030 (FR-015, FR-017; research R4): the pre-paint script gives the same answer as `resolveTheme`, and stays small. */
const source = fs.readFileSync(path.resolve(__dirname, '../theme/theme-init.js'), 'utf8');
const run = () => new Function(source)();
const html = () => document.documentElement;

const setDevice = (dark: boolean | null) => {
  if (dark === null) {
    // @ts-expect-error — a browser without matchMedia
    delete window.matchMedia;
    return;
  }
  window.matchMedia = vi.fn(() => ({ matches: dark })) as unknown as typeof window.matchMedia;
};

describe('theme-init.js', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    html().removeAttribute('data-theme');
    html().style.colorScheme = '';
  });

  it('is a small classic script with no imports', () => {
    expect(Buffer.byteLength(source)).toBeLessThanOrEqual(1024);
    expect(source).not.toMatch(/^\s*(import|export)\s/m);
  });

  const cases: Array<[string | null, boolean | null, ThemeChoice]> = [
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['system', true, 'system'],
    ['system', false, 'system'],
    ['purple', true, 'system'],
    [null, false, 'system'],
    ['system', null, 'system'],
  ];

  it.each(cases)('stored %s with a dark device = %s matches resolveTheme', (stored, dark, choice) => {
    if (stored !== null) localStorage.setItem('clinic-ui.theme', stored);
    setDevice(dark);
    run();
    const expected = resolveTheme(choice, dark === true);
    expect(html().dataset.theme).toBe(expected);
    expect(html().style.colorScheme).toBe(expected);
  });

  it('falls back to the device when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    setDevice(true);
    run();
    expect(html().dataset.theme).toBe('dark');
  });
});
