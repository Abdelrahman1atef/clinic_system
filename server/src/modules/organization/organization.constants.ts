import { $Enums } from '@prisma/client';

export const ORGANIZATION_STATUSES = Object.values($Enums.OrganizationStatus) as readonly $Enums.OrganizationStatus[];
export type OrganizationStatus = $Enums.OrganizationStatus;

/**
 * Fields a caller may set through the API (allow-list, data-model §4). 021 (MVP v1.16 §5): `logo` is no longer free
 * text — it is the storage key of an image uploaded through `POST /organizations/:id/logo`.
 */
export const ORGANIZATION_UPDATABLE_FIELDS = [
  'name', 'name_ar', 'email', 'phone', 'website', 'tax_id', 'license_number',
  'currency', 'timezone', 'locale', 'status', 'subscription_plan', 'patient_number_prefix',
] as const;

/** Fields accepted on creation (spec §5 Organization). */
export const ORGANIZATION_CREATE_FIELDS = ORGANIZATION_UPDATABLE_FIELDS;
