import api from './client';

/** 028 (MVP v1.23 §25 P35): the five metered limits of a plan. */
export type LimitKey = 'users' | 'providers' | 'branches' | 'messages_per_month' | 'storage_bytes';

export const LIMIT_KEYS: readonly LimitKey[] = ['users', 'providers', 'branches', 'messages_per_month', 'storage_bytes'];

export interface PlanModule {
  key: string;
  /** Written in the reader's language by the server. */
  name: string;
  kind: 'essential' | 'records' | 'tool';
  entitled: boolean;
  /** A records module the plan does not include: existing records stay readable, changes are off. */
  read_only: boolean;
}

export interface PlanLimit {
  key: LimitKey;
  /** `null` = unlimited. */
  allowed: number | null;
  used: number;
}

export interface PlanOverride {
  limit_key: LimitKey;
  /** `null` = unlimited while the override lasts. */
  value: number | null;
  ends_at: string;
  reason: string;
}

/** Where a clinic asks for another plan (`SUPPORT_*`) — any may be absent. */
export interface UpgradeHint {
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
}

/** `GET /plan` (Plan Read — Owner, Admin). */
export interface PlanUsage {
  plan: { id: string; code: string; name: string; name_ar: string };
  modules: PlanModule[];
  limits: PlanLimit[];
  overrides: PlanOverride[];
  trial_days_left: number | null;
  upgrade_hint: UpgradeHint;
}

export const get = async (): Promise<PlanUsage> => (await api.get<PlanUsage>('/plan')).data;

/** 079 WP-24 T140-01: the four states the server answers for a module in the clinic's store. */
export type StoreState = 'owned' | 'eligible' | 'dependent' | 'withheld';

/**
 * The resolver's own vocabulary for a refusal. `plan` and `prerequisite` appear because a refusal names them; a store entry is never withheld for either,
 * since a purchase can fix both.
 */
export type WithheldReason = 'plan' | 'specialty' | 'override' | 'flag' | 'prerequisite';

/** A platform switch's own state: on, off for ever, or on but not yet in force. */
export type FlagState = 'on' | 'off' | 'not_started';

export interface StoreEntry {
  key: string;
  kind: 'essential' | 'records' | 'tool';
  specialty: string;
  /** The catalogue's own key for the module's name, resolved in the reader's language by the page. */
  name_key: string;
  state: StoreState;
  /** The first prerequisite the clinic does not hold, when `state` is `dependent`. */
  missing_prerequisite: string | null;
  /** Why the clinic cannot buy this module at all, when `state` is `withheld`. */
  withheld_by: WithheldReason | null;
  /** The switch's own state, so "off for ever" and "not in force yet" do not read alike. */
  flag_state: FlagState | null;
}

/** Why one read-only module is read-only, as the session carries it (079 WP-24 T140-01). */
export interface ModuleWithheld {
  reason: WithheldReason;
  flag_state: FlagState | null;
  /** The prerequisite that kept it out, when the reason is `prerequisite`. */
  prerequisite: string | null;
}

/** `GET /plan/store` (Plan Read — Owner, Admin). */
export const store = async (): Promise<StoreEntry[]> => (await api.get<StoreEntry[]>('/plan/store')).data;
