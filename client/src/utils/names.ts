/**
 * 021 smoke walk 1: how a person's two names read. The interface language's name comes first — the Arabic name in the
 * Arabic interface (the English one when there is none), the English name otherwise — and the other one second.
 */

/** The given parts joined with single spaces (empty parts left out). */
export const joinName = (parts: readonly (string | null | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');

export interface NamePair {
  /** The name to show first. */
  primary: string;
  /** The other language's name, when there is one. */
  secondary: string | null;
  /** The language of `secondary` (its `lang` and `dir`). */
  secondaryLang: 'ar' | 'en';
}

export const namePair = (english: string, arabic: string | null | undefined, language: string): NamePair => {
  const ar = arabic?.trim() || null;
  return language.startsWith('ar')
    ? { primary: ar ?? english, secondary: ar ? english : null, secondaryLang: 'en' }
    : { primary: english, secondary: ar, secondaryLang: 'ar' };
};

interface PersonNames {
  first_name: string;
  middle_name?: string | null;
  last_name: string;
  first_name_ar?: string | null;
  middle_name_ar?: string | null;
  last_name_ar?: string | null;
}

/** A patient's or a user's names (with the middle name when there is one). */
export const personNames = (p: PersonNames, language: string): NamePair =>
  namePair(joinName([p.first_name, p.middle_name, p.last_name]), joinName([p.first_name_ar, p.middle_name_ar, p.last_name_ar]), language);
