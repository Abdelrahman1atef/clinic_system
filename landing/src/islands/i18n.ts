import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { Copy } from '../i18n';
import type { Lang } from '../data/site';

/**
 * 031: the kit's form controls read a few keys through react-i18next (`KIT_I18N_KEYS`); form islands start one small
 * i18next instance holding only those, from the island's own strings. The journey needs none (Button, Badge).
 */
export const initIslandI18n = (lang: Lang, kit: Copy['kit']) => {
  const resources = { common: { required_field: kit.required_field, dismiss: kit.dismiss, close: kit.close } };
  if (i18next.isInitialized) {
    i18next.addResourceBundle(lang, 'translation', resources, true, true);
    if (i18next.language !== lang) void i18next.changeLanguage(lang);
    return;
  }
  void i18next.use(initReactI18next).init({
    lng: lang,
    fallbackLng: lang,
    resources: { [lang]: { translation: resources } },
    interpolation: { escapeValue: false },
    initAsync: false,
  });
};
