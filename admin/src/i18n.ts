import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import Backend from 'i18next-http-backend';
import LanguageDetector from 'i18next-browser-languagedetector';

// Under Vitest the catalogues are injected statically by src/test/setup.ts, so the HTTP backend is skipped.
const isTest = import.meta.env.MODE === 'test';

if (!isTest) {
  i18n.use(Backend).use(LanguageDetector);
}

i18n.use(initReactI18next).init({
  fallbackLng: 'en',
  supportedLngs: ['en', 'ar'],
  // The first-head script resolves the saved choice or navigator language; detect its html.lang result on mount.
  detection: { order: ['htmlTag'] },
  lng: isTest ? 'en' : undefined,
  debug: false,
  ns: ['translation'],
  defaultNS: 'translation',
  partialBundledLanguages: true,
  interpolation: { escapeValue: false },
  backend: { loadPath: '/locales/{{lng}}/{{ns}}.json' },
});

export default i18n;
