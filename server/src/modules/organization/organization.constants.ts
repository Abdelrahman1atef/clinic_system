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
  'currency', 'timezone', 'locale', 'patient_number_prefix', 'follow_up_window_days',
  // 021 (MVP v1.16 §10 r.FR-070, research R24): off by default; turning it off hides dictation for every user.
  'voice_dictation_enabled',
  'mfa_required_for_all',
  // 051 (MVP v1.49 §5, §9 rule 26): off by default; on, a new service must be linked to a diagnosis of the patient.
  'services_need_diagnosis',
] as const;

/** MVP v1.16 §5 / §9 rule 23 (FR-122): the follow-up window, in days (the hub_cycle migration's CHECK holds the same). */
export const FOLLOW_UP_WINDOW_DAYS = { min: 1, max: 365 } as const;

