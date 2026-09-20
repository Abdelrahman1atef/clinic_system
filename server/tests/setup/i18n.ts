import en from '../../src/config/locales/en/translation.json';
import ar from '../../src/config/locales/ar/translation.json';

type Catalogue = Record<string, Record<string, string>>;

const catalogues: Record<'en' | 'ar', Catalogue> = { en: en as Catalogue, ar: ar as Catalogue };

/** Resolves a dotted key (e.g. "errors.unauthorized") from the static catalogues. */
export const msg = (key: string, lng: 'en' | 'ar' = 'en'): string => {
  const [group, name] = key.split('.');
  const value = catalogues[lng][group]?.[name];
  if (value === undefined) throw new Error(`Missing ${lng} catalogue key: ${key}`);
  return value;
};

/** Interpolates {{field}} etc. the way i18next does for the simple templates used here. */
export const msgWith = (key: string, params: Record<string, string | number>, lng: 'en' | 'ar' = 'en'): string =>
  Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{{${k}}}`, String(v)), msg(key, lng));

export const field = (name: string, lng: 'en' | 'ar' = 'en') => msg(`fields.${name}`, lng);
