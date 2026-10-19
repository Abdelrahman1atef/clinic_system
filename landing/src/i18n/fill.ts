import type { Lang } from '../data/site';

/**
 * 031: placeholder filling and paths — no dictionary imports, so islands can use them without bundling every language.
 * The brand comes from configuration (placeholder until decision D12).
 */
export const brand = (lang: Lang): string =>
  (lang === 'ar' ? import.meta.env.PUBLIC_BRAND_NAME_AR : import.meta.env.PUBLIC_BRAND_NAME) || (lang === 'ar' ? 'نظام العيادة' : 'Clinic System');

/** Fills `{name}` placeholders; `{brand}` is always available. */
export const fill = (text: string, lang: Lang, vars: Record<string, string | number> = {}): string =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => (key === 'brand' ? brand(lang) : key in vars ? String(vars[key]) : match));

export const otherLang = (lang: Lang): Lang => (lang === 'ar' ? 'en' : 'ar');

/** The same page in the other language: `/pricing/` ⇄ `/en/pricing/`. */
export const switchPath = (path: string, lang: Lang): string => (lang === 'ar' ? `/en${path === '/' ? '/' : path}` : path.replace(/^\/en(\/|$)/, '/'));

export const localePath = (path: string, lang: Lang): string => (lang === 'en' ? `/en${path}` : path);
