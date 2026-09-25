import { $Enums } from '@prisma/client';

export const DOCUMENT_CATEGORIES = Object.values($Enums.DocumentCategory) as readonly $Enums.DocumentCategory[];
export type DocumentCategory = $Enums.DocumentCategory;

/** v1.4 rule 6 — only these categories may carry `tooth_numbers`. */
export const TOOTH_CATEGORIES: readonly DocumentCategory[] = ['xray', 'photo'];

export const ARCHIVED_FILTERS = ['exclude', 'include', 'only'] as const;
export type ArchivedFilter = (typeof ARCHIVED_FILTERS)[number];

export const MAX_TEETH = 52;
export const MAX_TITLE = 255;
export const MAX_DESCRIPTION = 5000;

const NAME_SELECT = {
  id: true,
  first_name: true,
  last_name: true,
  first_name_ar: true,
  last_name_ar: true,
} as const;

export const DTO_INCLUDE = {
  uploader: { select: NAME_SELECT },
  archiver: { select: NAME_SELECT },
  encounter: { select: { id: true, encounter_number: true, encounter_date: true, status: true } },
} as const;
