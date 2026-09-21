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
  lng: isTest ? 'en' : undefined,
  debug: false,
  interpolation: {
    escapeValue: false, // not needed for react as it escapes by default
  },
  backend: {
    loadPath: '/locales/{{lng}}/{{ns}}.json',
  },
});

export default i18n;
