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

/**
 * What a screen calls a member of staff: their name, else the e-mail they sign in with. A person with no name is an ordinary state - the desktop setup
 * creates its Owner without one when nobody types it (#451).
 */
export const personLabel = (p: PersonNames & { email: string | null; username?: string | null }, language: string): string =>
  personNames(p, language).primary || p.username || p.email || '';

/**
 * A clinic's name for display: its own language's name when it has one, the other language's when it does not. A clinic named in only one language - the common
 * case for a clinic that never filled the English name - still shows a name in both interfaces, instead of a blank where the name belongs.
 */
export const clinicName = (english: string | null | undefined, arabic: string | null | undefined, language: string): string => {
  // Trimmed like every other text field: a name of spaces is no name, and it must not print as one.
  const clean = (value: string | null | undefined) => (value ?? '').trim();
  const pair = namePair(clean(english), clean(arabic), language);
  return pair.primary || pair.secondary || '';
};
