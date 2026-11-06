/** v1.63.13 (MVP §12 rule 47): the cash count. */
export const ENTITY_TYPE = 'cash_count';

/** What a reviewer decided about a shortage or a surplus - the decision, never money. */
export const RESOLUTIONS = ['explained', 'accepted'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/** The note of a count, a review and a void: 3-300 characters where mandatory (the count's own note is optional). */
export const NOTE_MIN = 3;
export const NOTE_MAX = 300;

/** The longest list page. */
export const MAX_TAKE = 100;

/** What a row of the list is: a baseline, a balanced count, an open or a reviewed difference, or a voided count. */
export type CountState = 'baseline' | 'balanced' | 'open' | 'reviewed' | 'voided';
