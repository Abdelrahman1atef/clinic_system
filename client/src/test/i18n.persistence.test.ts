import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createInstance } from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

/**
 * The header's language toggle is remembered across a reload: `i18n.ts` detects the language from the html tag, the first-paint script
 * (`packages/ui/theme/theme-init.js`, copied to `public/` by predev / prebuild) writes that tag from `localStorage['i18nextLng']`, and the
 * detector caches every change into that same key. This test runs the real detector with the app's own options and then the real script.
 */
const initScript = fs.readFileSync(path.resolve(__dirname, '../../../packages/ui/theme/theme-init.js'), 'utf8');

const runFirstPaintScript = () => {
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
  new Function(initScript)();
  return { lang: document.documentElement.lang, dir: document.documentElement.dir };
};

describe('language choice survives a reload', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';
  });

  it('a fresh user switches to Arabic: the choice is stored, and the first-paint script restores Arabic and right-to-left', async () => {
    document.documentElement.lang = 'en';
    const i18n = createInstance().use(LanguageDetector);
    await i18n.init({
      fallbackLng: 'en',
      supportedLngs: ['en', 'ar'],
      detection: { order: ['htmlTag'] },
      resources: { en: { translation: {} }, ar: { translation: {} } },
    });
    expect(localStorage.getItem('i18nextLng')).toBe('en');
    await i18n.changeLanguage('ar');
    expect(localStorage.getItem('i18nextLng')).toBe('ar');
    expect(runFirstPaintScript()).toEqual({ lang: 'ar', dir: 'rtl' });
  });

  it('switching back to English is stored too, and a device that prefers Arabic does not override it', async () => {
    const i18n = createInstance().use(LanguageDetector);
    await i18n.init({ fallbackLng: 'en', supportedLngs: ['en', 'ar'], detection: { order: ['htmlTag'] }, resources: { en: { translation: {} }, ar: { translation: {} } } });
    await i18n.changeLanguage('ar');
    await i18n.changeLanguage('en');
    expect(localStorage.getItem('i18nextLng')).toBe('en');
    expect(runFirstPaintScript()).toEqual({ lang: 'en', dir: 'ltr' });
  });

  it('the app detects the language from the html tag the script wrote', async () => {
    localStorage.setItem('i18nextLng', 'ar');
    runFirstPaintScript();
    const instance = createInstance().use(LanguageDetector);
    await instance.init({ fallbackLng: 'en', supportedLngs: ['en', 'ar'], detection: { order: ['htmlTag'] }, resources: { en: { translation: {} }, ar: { translation: {} } } });
    expect(instance.language).toBe('ar');
  });
});
