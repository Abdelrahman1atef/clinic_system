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

/**
 * MVP v1.6 §6 rule 9 (014 research R4): the only interface preferences a user may store, each with its allowed
 * values. Anything else is refused on write and dropped on read.
 */
export const PREFERENCE_VALUES = {
  last_booking_source: Object.values($Enums.AppointmentSource) as readonly string[],
  tooth_label_mode: ['universal', 'fdi', 'palmer'],
  chart_work_view: ['existing', 'planned', 'both'],
  chart_style: ['basic', 'advanced'],
  time_format: ['12h', '24h'],
} as const satisfies Record<string, readonly string[]>;

export type PreferenceKey = keyof typeof PREFERENCE_VALUES;
export type Preferences = Partial<Record<PreferenceKey, string>>;

export const PREFERENCE_KEYS = Object.keys(PREFERENCE_VALUES) as PreferenceKey[];

export const isPreferenceKey = (key: string): key is PreferenceKey => (PREFERENCE_KEYS as string[]).includes(key);

export const isAllowedPreference = (key: PreferenceKey, value: unknown): value is string =>
  typeof value === 'string' && (PREFERENCE_VALUES[key] as readonly string[]).includes(value);

/** Keeps only known keys with allowed values; anything that is not a plain object reads as no preferences. */
export const cleanPreferences = (raw: unknown): Preferences => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Preferences = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isPreferenceKey(key) && isAllowedPreference(key, value)) out[key] = value;
  }
  return out;
};
