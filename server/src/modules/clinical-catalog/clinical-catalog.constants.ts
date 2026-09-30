import { $Enums } from '@prisma/client';

export const FINDING_KINDS = Object.values($Enums.ClinicalFindingKind) as readonly $Enums.ClinicalFindingKind[];
export const CODE_SYSTEMS = Object.values($Enums.ClinicalCodeSystem) as readonly $Enums.ClinicalCodeSystem[];
export const DENTAL_CONDITIONS = Object.values($Enums.ToothConditionType) as readonly $Enums.ToothConditionType[];
export const TOOTH_STATUSES = Object.values($Enums.ToothStatus) as readonly $Enums.ToothStatus[];

/** What the admin page may send (spec §9 v1.10 ClinicalCatalogItem). */
export const CATALOG_CREATE_FIELDS = ['kind', 'code_system', 'code', 'name', 'name_ar', 'synonyms', 'dental_condition', 'tooth_status'] as const;
export const CATALOG_UPDATE_FIELDS = ['kind', 'code_system', 'code', 'name', 'name_ar', 'synonyms', 'dental_condition', 'tooth_status'] as const;
/** Seeded (`is_system`) entries accept only these — the rest is fixed (research R11). */
export const CATALOG_SYSTEM_EDITABLE = ['name_ar', 'synonyms', 'dental_condition', 'tooth_status'] as const;

export const SEARCH_LIMIT = 20;
export const MOST_USED_LIMIT = 10;
export const MOST_USED_DAYS = 90;
export const MAX_SYNONYMS = 20;
export const MAX_SYNONYM_LENGTH = 100;
export const MAX_QUERY_LENGTH = 100;
export const SEED_CHUNK = 200;

export const CATALOG_STATUSES = ['active', 'inactive', 'all'] as const;
export type CatalogStatus = (typeof CATALOG_STATUSES)[number];
