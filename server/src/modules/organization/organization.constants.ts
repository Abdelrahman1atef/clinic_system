import { $Enums } from '@prisma/client';

export const ORGANIZATION_STATUSES = Object.values($Enums.OrganizationStatus) as readonly $Enums.OrganizationStatus[];
export type OrganizationStatus = $Enums.OrganizationStatus;

/** Fields a caller may set through the API (allow-list, data-model §4). */
export const ORGANIZATION_UPDATABLE_FIELDS = [
  'name', 'name_ar', 'logo', 'email', 'phone', 'website', 'tax_id', 'license_number',
  'currency', 'timezone', 'locale', 'status', 'subscription_plan', 'patient_number_prefix',
] as const;

/** Fields accepted on creation (spec §5 Organization). */
export const ORGANIZATION_CREATE_FIELDS = ORGANIZATION_UPDATABLE_FIELDS;
