import { $Enums } from '@prisma/client';

export const USER_STATUSES = Object.values($Enums.UserStatus) as readonly $Enums.UserStatus[];
export type UserStatus = $Enums.UserStatus;

export const USER_CREATE_FIELDS = [
  'organization_id', 'branch_id', 'email', 'first_name', 'last_name', 'first_name_ar', 'last_name_ar',
  'phone', 'avatar', 'is_provider', 'specialty', 'license_number', 'status',
] as const;
export const USER_UPDATABLE_FIELDS = USER_CREATE_FIELDS.filter((f) => f !== 'organization_id');

/** Columns safe to return to clients (never password_hash). */
export const USER_PUBLIC_SELECT = {
  id: true, organization_id: true, branch_id: true, email: true, first_name: true, last_name: true,
  first_name_ar: true, last_name_ar: true, phone: true, avatar: true, is_provider: true, specialty: true,
  license_number: true, status: true, last_login_at: true, created_at: true, updated_at: true,
  user_roles: { select: { role: { select: { id: true, name: true, slug: true } } } },
} as const;
