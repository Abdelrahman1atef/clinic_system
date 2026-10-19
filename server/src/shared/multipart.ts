/**
 * Audit 2026-10-19 (A7-01): multipart field names never use brackets in this application (repeated fields carry lists,
 * e.g. `tooth_numbers`). multer's append-field turns `category[4294967294]` into a sparse array of length 2³²−1 that the
 * validators then walk for minutes, freezing the API for every clinic — so every multer instance refuses bracketed
 * names (multer answers `LIMIT_FIELD_NESTING` / `LIMIT_FIELD_ARRAY_INDEX`, which each upload wrapper maps to a 400).
 */
export const MULTIPART_FIELD_LIMITS = { fieldNestingDepth: 0, fieldArrayIndexLimit: 0 } as const;
