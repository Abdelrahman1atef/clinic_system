import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import Backend from 'i18next-http-backend';
import LanguageDetector from 'i18next-browser-languagedetector';

// Under Vitest the catalogues are injected statically by src/test/setup.ts, so
// the HTTP backend (which would try to fetch /locales/…) is skipped.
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
  // 026 (R29, FR-054/FR-055): only `translation` ships in the initial download; the `help` namespace (the guide's
  // text) is requested on demand, by `i18n.loadNamespaces('help')`, the moment `Help.tsx`/`HelpButton.tsx` mount.
  ns: ['translation'],
  defaultNS: 'translation',
  partialBundledLanguages: true,
  interpolation: {
    escapeValue: false, // not needed for react as it escapes by default
  },
  backend: {
    loadPath: '/locales/{{lng}}/{{ns}}.json',
  },
});

export default i18n;
