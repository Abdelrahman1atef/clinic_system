import { $Enums } from '@prisma/client';

/** 040 (MVP v1.36 §3 S1): the kinds of field — mirrored in client/src/api/text-suggestions.ts. */
export const TEXT_SUGGESTION_CONTEXTS = Object.values($Enums.TextSuggestionContext) as readonly $Enums.TextSuggestionContext[];
export const TEXT_SUGGESTION_LANGUAGES = Object.values($Enums.TextSuggestionLanguage) as readonly $Enums.TextSuggestionLanguage[];

/** `scope` of a create: `clinic` = everyone's (Text Suggestions Write), `mine` = the caller's own (S6). */
export const TEXT_SUGGESTION_SCOPES = ['clinic', 'mine'] as const;
export type TextSuggestionScope = (typeof TEXT_SUGGESTION_SCOPES)[number];

/** §3 entity: title and text lengths. */
export const MAX_TITLE = 80;
export const MAX_BODY = 2000;
export const MAX_QUERY = 100;
export const MAX_SORT_ORDER = 100_000;
/** S6: personal suggestions a person may keep (deleted ones do not count). */
export const MAX_PERSONAL_PER_USER = 200;
/** A list never answers more than this many rows (a clinic keeps far fewer per kind of field). */
export const LIST_LIMIT = 500;
/** A new suggestion goes this far after the last one of its list (room to move rows between). */
export const SORT_STEP = 10;

/** What an update may send (mass-assignment guard; the scope of a suggestion never changes). */
export const UPDATE_FIELDS = ['context', 'language', 'title', 'body', 'sort_order', 'is_active'] as const;
