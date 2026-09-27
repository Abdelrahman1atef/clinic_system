/**
 * 014 research R15 ("save and add another"): the next name in a series — the last run of digits goes up by one and
 * keeps its zero padding. `Chair 9` → `Chair 10`, `R-09` → `R-10`, `Room 2B` → `Room 3B`. Without digits there is
 * no obvious next value, so the field starts empty.
 */
export const nextInSeries = (value: string): string => {
  const match = /(\d+)(?!.*\d)/.exec(value);
  if (!match) return '';
  const digits = match[1];
  const next = String(Number(digits) + 1).padStart(digits.length, '0');
  return value.slice(0, match.index) + next + value.slice(match.index + digits.length);
};

/**
 * 014 research R11 (audit S003-3a): a role slug from its name — lowercase ASCII letters, digits and underscores, the
 * server's `^[a-z0-9_]+$` rule. Accents are dropped; names with no Latin letters give `''` (the user types one).
 */
export const slugify = (name: string, max = 50): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max)
    .replace(/_+$/g, '');
