import { $Enums } from '@prisma/client';

/**
 * 053 (MVP v1.51 §28 RX13): the clinic's drug list — one per organisation, readable by prescribers and editors, changed by
 * Drug Catalog Write (Owner, Admin). Entries are deactivated, never deleted; a seeded entry keeps its identity.
 */

export const DRUG_FORMS = Object.values($Enums.DrugForm) as readonly $Enums.DrugForm[];
export const DRUG_ROUTES = Object.values($Enums.DrugRoute) as readonly $Enums.DrugRoute[];
export const DOSE_UNITS = Object.values($Enums.DoseUnit) as readonly $Enums.DoseUnit[];
export const DOSE_FREQUENCIES = Object.values($Enums.DoseFrequency) as readonly $Enums.DoseFrequency[];
export const PREGNANCY_ADVICE = Object.values($Enums.DrugPregnancyAdvice) as readonly $Enums.DrugPregnancyAdvice[];

/** Every dental specialty slug of the registry (`specialty.seed.ts`): the starter list is seeded for any of them (RX13). */
export const DENTAL_SPECIALTY_SLUGS = [
  'dentistry', 'general-dentistry', 'periodontics', 'endodontics', 'prosthodontics', 'orthodontics', 'oral-surgery', 'pediatric-dentistry',
] as const;

/** RX13: a seeded entry keeps these four (the clinic may change everything else, or deactivate it). */
export const IDENTITY_FIELDS = ['generic_name', 'form', 'strength', 'route'] as const;

/** What a create or an update may send (mass-assignment guard). */
export const DRUG_FIELDS = [
  'generic_name', 'generic_name_ar', 'brand_names', 'form', 'route', 'strength', 'strength_mg', 'strength_per_ml', 'atc_code', 'default_dose', 'dose_unit',
  'default_frequency', 'default_duration_days', 'default_instructions_en', 'default_instructions_ar', 'max_daily_mg_adult', 'min_age_years',
  'paed_mg_per_kg_dose_min', 'paed_mg_per_kg_dose_max', 'paed_max_mg_per_kg_day', 'paed_max_single_mg', 'safety_classes', 'pregnancy', 'controlled',
] as const;

/** Search answers; the prescriber's list on focus (RX13: the 10 most used of the last 180 days). */
export const SEARCH_LIMIT = 20;
export const MOST_USED_LIMIT = 10;
export const MOST_USED_DAYS = 180;
/** The admin list's page size and its largest. */
export const PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
/** Seed rows written per statement. */
export const SEED_CHUNK = 50;

export const MAX_BRANDS = 10;
export const MAX_BRAND_LENGTH = 60;

export type CatalogStatus = 'active' | 'inactive' | 'all';
export const CATALOG_STATUSES: readonly CatalogStatus[] = ['active', 'inactive', 'all'];
