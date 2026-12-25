import { $Enums } from '@prisma/client';

export const ORGANIZATION_STATUSES = Object.values($Enums.OrganizationStatus) as readonly $Enums.OrganizationStatus[];
export type OrganizationStatus = $Enums.OrganizationStatus;

/**
 * Fields a clinic may set through the API (allow-list, data-model §4). 027 (MVP v1.22 §5 rule 12): `status` and
 * `subscription_plan` are platform-owned — they are not here, so a clinic's Owner can neither suspend nor re-plan it. 021 (MVP v1.16 §5): `logo` is no longer free
 * text — it is the storage key of an image uploaded through `POST /organizations/:id/logo`; `follow_up_window_days` is
 * the follow-up window of §9 rule 23.
 */
export const ORGANIZATION_UPDATABLE_FIELDS = [
  'name', 'name_ar', 'email', 'phone', 'website', 'tax_id', 'license_number',
  // The clinic's own details at the foot of an invoice: a postal address and a payment instruction (blank = nothing printed).
  // #466: each has its Arabic variant beside it, and a document prints the one in its own language (falling back to the other).
  'address', 'payment_instructions', 'address_ar', 'payment_instructions_ar',
  'currency', 'timezone', 'locale', 'patient_number_prefix', 'follow_up_window_days',
  // Owner decision 2026-12-22: the clinic's first day of the week (0 Sunday … 6 Saturday) - Saturday unless it chooses.
  'week_starts_on',
  // 021 (MVP v1.16 §10 r.FR-070, research R24): off by default; turning it off hides dictation for every user.
  'voice_dictation_enabled',
  'mfa_required_for_all',
  // 051 (MVP v1.49 §5, §9 rule 26): off by default; on, a new service must be linked to a diagnosis of the patient.
  'services_need_diagnosis',
  // v1.63.10 (MVP §5, §9 rule 31): no service before the consultation is recorded - off by default and for every clinic, the Owner's choice.
  'services_need_record',
  // 052 (MVP v1.50 §5, §9 rule 23): free follow-ups in the window (1–20; null = no limit).
  'free_follow_ups',
  // 053 (MVP v1.51 §5, §28 RX15): the paper a prescription prints on (a5 by default, or a4).
  'prescription_paper_size',
] as const;

/** 053 (MVP v1.51 §5): the prescription paper sizes. */
export const PRESCRIPTION_PAPER_SIZES = Object.values($Enums.PrescriptionPaperSize) as readonly $Enums.PrescriptionPaperSize[];

/**
 * #250: what a new organisation is created with - the updatable fields plus the country, which is chosen once at setup. `createOrganization` picks from this list,
 * so a caller that forgets the currency or the country gets a refusal from the database instead of a row carrying a market nobody chose. The country is deliberately
 * not updatable: it decides the VAT defaults and the currency, both written at setup, and a PATCH that moved it would rewrite the tax rules under invoices that were
 * already issued.
 *
 * 079 (specialty at setup): `type` is here for the same reason - it is chosen once, at setup, and it is what the clinic's default specialty follows. It stays out of
 * the updatable list: a clinic that could move its own type could grant itself modules nobody sold it.
 */
export const ORGANIZATION_CREATE_FIELDS = [...ORGANIZATION_UPDATABLE_FIELDS, 'country', 'type'] as const;

/**
 * Owner decision 2026-12-22: the days of the week as `getUTCDay` numbers - 0 Sunday … 6 Saturday. The clinic's week (the
 * calendar's week view, a weekly report's buckets) starts on `Organization.week_starts_on`, Saturday by default (the
 * migration's CHECK holds the same range).
 */
export const WEEK_STARTS_ON = { min: 0, max: 6, default: 6 } as const;

/** MVP v1.16 §5 / §9 rule 23 (FR-122): the follow-up window, in days (the hub_cycle migration's CHECK holds the same). */
export const FOLLOW_UP_WINDOW_DAYS = { min: 1, max: 365 } as const;

/** 052 (MVP v1.50 §5): the free follow-ups in the window (the bill_handoff migration's CHECK holds the same). */
export const FREE_FOLLOW_UPS = { min: 1, max: 20 } as const;

/**
 * 052 (owner decision 2026-10-28): a clinic created from v1.50 on starts with one free follow-up per consultation — the console,
 * self-service sign-up, the bootstrap and demo CLIs and the dev seed. Clinics that existed before keep NULL (no limit, the rule as
 * it was) until their Owner chooses — the *Finish setup* list recommends it.
 */
export const NEW_CLINIC_FREE_FOLLOW_UPS = 1;

/**
 * Owner decision 2026-10-30 (MVP v1.53 §5, §9 rule 26): no service without a diagnosis first — a clinic is created with
 * *Services need a diagnosis* on (the same creation paths as above); the clinics that existed were switched on once by the
 * `services_need_diagnosis_on` migration. The Owner may still turn it off.
 */
export const NEW_CLINIC_SERVICES_NEED_DIAGNOSIS = true;

