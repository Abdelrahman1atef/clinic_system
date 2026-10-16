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
