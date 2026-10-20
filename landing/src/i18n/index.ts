import { en, type Dict } from './en';
import { ar } from './ar';
import type { Lang } from '../data/site';

/** 031: the site's translations — one typed dictionary per language; pages read them at build time. */
export const DICTS: Record<Lang, Dict> = { en, ar };

export const dict = (lang: Lang): Dict => DICTS[lang];

/** What an island needs, for one language only (islands never import both dictionaries). */
export const ISLAND_SECTIONS = ['nav', 'journey', 'scene', 'status', 'screens', 'tour', 'convert', 'forms', 'unsubscribe', 'kit'] as const;
export type Copy = Pick<Dict, (typeof ISLAND_SECTIONS)[number]>;

export const copyFor = (lang: Lang): Copy => Object.fromEntries(ISLAND_SECTIONS.map((key) => [key, DICTS[lang][key]])) as Copy;

/**
 * 033 (LANDING §12): the home journey's strings — every island section but the forms' and the unsubscribe page's, which
 * its stages never read (those pages hydrate their own island). Serialised into the home page's HTML, so it stays small.
 */
export const journeyCopy = (lang: Lang): Copy => {
  const { forms: _forms, unsubscribe: _unsubscribe, ...rest } = copyFor(lang);
  return rest as Copy;
};

export { brand, fill, localePath, otherLang, switchPath } from './fill';
