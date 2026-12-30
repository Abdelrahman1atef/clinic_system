import { $Enums } from '@prisma/client';

export const USER_STATUSES = Object.values($Enums.UserStatus) as readonly $Enums.UserStatus[];
export type UserStatus = $Enums.UserStatus;
/** 031 (§6 rule 25): `invited` is set only by an invitation, never by a create or an update. */
export const SETTABLE_USER_STATUSES = USER_STATUSES.filter((status) => status !== 'invited');

/**
 * Fields a caller may set. 021 (MVP v1.16 §6 rule 13): `avatar` is no longer free text — it is the storage key of a
 * photo uploaded through `POST /users/:id/avatar` or `/users/me/avatar`; `employee_number` and `default_room_id` are
 * the staff details (unique in the organisation / a room of the user's branch, checked by the service).
 */
export const USER_CREATE_FIELDS = [
  'organization_id', 'branch_id', 'username', 'email', 'first_name', 'last_name', 'first_name_ar', 'last_name_ar',
  'phone', 'is_provider', 'specialty', 'license_number', 'status', 'employee_number', 'default_room_id',
] as const;
export const USER_UPDATABLE_FIELDS = USER_CREATE_FIELDS.filter((f) => f !== 'organization_id');

/** MVP v1.16 §6: the employee number's length (the column is VARCHAR(30)). */
export const EMPLOYEE_NUMBER_MAX = 30;

/** 064 (owner 2026-12-30): the sign-in name's length (the column is VARCHAR(40)); the pattern is the validator's. */
export const SIGN_IN_NAME_MAX = 40;

/** 064: the staff code's length (the column is VARCHAR(30)) — the clinic's own short code, per branch. */
export const STAFF_CODE_MAX = 30;

/** Columns safe to return to clients (never password_hash). */
export const USER_PUBLIC_SELECT = {
  id: true, organization_id: true, branch_id: true, email: true, first_name: true, last_name: true,
  first_name_ar: true, last_name_ar: true, phone: true, avatar: true, is_provider: true, specialty: true,
  license_number: true, status: true, last_login_at: true, created_at: true, updated_at: true,
  employee_number: true, default_room_id: true, mfa_enrolled_at: true, identity_id: true, default_room: { select: { id: true, name: true } },
  // 064 (owner 2026-12-30): the sign-in name — the identifier the person types, and the e-mail is now optional.
  username: true,
  user_roles: { select: { role: { select: { id: true, name: true, slug: true } } } },
  // 047 (MVP v1.45 §6 rule 35): the branches the member works in (`branch_id` is their default).
  // 064: with the staff code the member carries in each of them.
  branches: { select: { branch_id: true, staff_code: true } },
} as const;

/** 021 (MVP v1.16): the eight probing segments — quadrant (upper/lower, right/left) × buccal (`b`) or oral (`o`). */
export const PERIO_SEGMENTS = ['ur_b', 'ul_b', 'ul_o', 'ur_o', 'll_o', 'lr_o', 'lr_b', 'll_b'] as const;
/** Mesial → distal or distal → mesial. */
export const PERIO_DIRECTIONS = ['md', 'dm'] as const;
export type PerioProbingStep = { segment: (typeof PERIO_SEGMENTS)[number]; direction: (typeof PERIO_DIRECTIONS)[number] };

/** What a preference key may hold (021 research R30). */
export type PreferenceRule =
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'boolean' }
  /** A list without repeats drawn from `values` (may be empty). */
  | { kind: 'subset'; values: readonly string[] }
  /** Eight segment/direction pairs, each segment once. */
  | { kind: 'probing_order' };

const BOOLEAN = { kind: 'boolean' } as const;

/**
 * MVP v1.6 §6 rule 9 (014 research R4), typed in 021 (data-model *Preferences*): the only interface preferences a
 * user may store, each with its rule. Anything else is refused on write and dropped on read.
 */
export const PREFERENCE_RULES = {
  last_booking_source: { kind: 'enum', values: Object.values($Enums.AppointmentSource) as readonly string[] },
  tooth_label_mode: { kind: 'enum', values: ['universal', 'fdi', 'palmer'] },
  chart_work_view: { kind: 'enum', values: ['existing', 'planned', 'both'] },
  chart_style: { kind: 'enum', values: ['basic', 'advanced'] },
  time_format: { kind: 'enum', values: ['12h', '24h'] },
  perio_probing_order: { kind: 'enum', values: ['standard', 'bern', 'right_to_left', 'custom'] },
  perio_probing_custom: { kind: 'probing_order' },
  perio_entry_mode: { kind: 'enum', values: ['passes', 'pairs'] },
  perio_indices: { kind: 'subset', values: ['plaque', 'pi_gi', 'implant_indices', 'recession'] },
  perio_graph_mirror: BOOLEAN,
  hide_wisdom_teeth: BOOLEAN,
  chart_layers: { kind: 'subset', values: ['pulp', 'bone', 'ortho'] },
  chart_summary_grouping: { kind: 'enum', values: ['jaw', 'quadrant', 'sextant'] },
  voice_dictation: BOOLEAN,
  /** 060 (MVP v1.60 §6 rule 9): the chime that plays with a new bill's pop-up (on by default). */
  bill_alert_sound: BOOLEAN,
  staff_chat_sound: BOOLEAN,
  sidebar_collapsed: BOOLEAN,
  /** 030 (MVP v1.25 §3 T3): Light / Dark / System; missing means System. */
  theme: { kind: 'enum', values: ['light', 'dark', 'system'] },
  /** 041 (MVP v1.40 §8 rule 27): the waiting room as a table (default) or as today's cards. */
  waiting_view: { kind: 'enum', values: ['table', 'cards'] },
} as const satisfies Record<string, PreferenceRule>;

export type PreferenceKey = keyof typeof PREFERENCE_RULES;
export type PreferenceValue = string | boolean | string[] | PerioProbingStep[];
export type Preferences = Partial<Record<PreferenceKey, PreferenceValue>>;

export const PREFERENCE_KEYS = Object.keys(PREFERENCE_RULES) as PreferenceKey[];

export const isPreferenceKey = (key: string): key is PreferenceKey => (PREFERENCE_KEYS as string[]).includes(key);

const isPlainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

const isSubset = (value: unknown, allowed: readonly string[]): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string' && allowed.includes(v)) && new Set(value).size === value.length;

const isProbingOrder = (value: unknown): value is PerioProbingStep[] =>
  Array.isArray(value) &&
  value.length === PERIO_SEGMENTS.length &&
  value.every(
    (step) =>
      isPlainObject(step) &&
      Object.keys(step).length === 2 &&
      (PERIO_SEGMENTS as readonly unknown[]).includes(step.segment) &&
      (PERIO_DIRECTIONS as readonly unknown[]).includes(step.direction)
  ) &&
  new Set(value.map((step) => step.segment)).size === PERIO_SEGMENTS.length;

export const isAllowedPreference = (key: PreferenceKey, value: unknown): value is PreferenceValue => {
  const rule: PreferenceRule = PREFERENCE_RULES[key];
  if (rule.kind === 'enum') return typeof value === 'string' && rule.values.includes(value);
  if (rule.kind === 'boolean') return typeof value === 'boolean';
  if (rule.kind === 'subset') return isSubset(value, rule.values);
  return isProbingOrder(value);
};

/** Lists and the custom order are compared by content, so an equal list is not a change. */
export const samePreferenceValue = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** Keeps only known keys with allowed values; anything that is not a plain object reads as no preferences. */
export const cleanPreferences = (raw: unknown): Preferences => {
  if (!isPlainObject(raw)) return {};
  const out: Preferences = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isPreferenceKey(key) && isAllowedPreference(key, value)) out[key] = value;
  }
  return out;
};
