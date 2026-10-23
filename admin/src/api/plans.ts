import api from './client';

export type PlanStatus = 'active' | 'retired';
export type LimitKey = 'users' | 'providers' | 'branches' | 'messages_per_month' | 'storage_bytes';
export const LIMIT_KEYS: LimitKey[] = ['users', 'providers', 'branches', 'messages_per_month', 'storage_bytes'];
/** A whole number, or `null` for unlimited. */
export type PlanLimits = Record<LimitKey, number | null>;

export interface Plan {
  id: string;
  code: string;
  name: string;
  name_ar: string;
  price_monthly: number;
  price_yearly: number;
  currency: string;
  limits: PlanLimits;
  module_keys: string[];
  is_public: boolean;
  sort_order: number;
  status: PlanStatus;
  tenants_count?: number;
  updated_at: string;
}

export interface ModuleInfo {
  key: string;
  name: string;
  name_ar: string;
  kind: 'essential' | 'records' | 'tool';
  specialty: 'core' | 'dentistry' | 'dermatology';
  resources: string[];
  sub_features: string[];
}

export interface PlanInput {
  code: string;
  name: string;
  name_ar: string;
  price_monthly: number;
  price_yearly: number;
  limits: PlanLimits;
  module_keys: string[];
  is_public: boolean;
  sort_order: number;
}

export const list = async (status?: PlanStatus): Promise<Plan[]> => (await api.get<Plan[]>('/plans', { params: status ? { status } : {} })).data;

export const modules = async (): Promise<ModuleInfo[]> => (await api.get<ModuleInfo[]>('/modules')).data;

export const create = async (input: PlanInput): Promise<Plan> => (await api.post<Plan>('/plans', input)).data;

/** `updated_at` is the version the operator read: a plan changed since then answers 409 `errors.stale_version`. */
export const update = async (id: string, updatedAt: string, input: Partial<Omit<PlanInput, 'code'>>): Promise<Plan> =>
  (await api.patch<Plan>(`/plans/${id}`, { ...input, updated_at: updatedAt })).data;

export const retire = async (id: string): Promise<Plan> => (await api.post<Plan>(`/plans/${id}/retire`)).data;

export const unretire = async (id: string): Promise<Plan> => (await api.post<Plan>(`/plans/${id}/unretire`)).data;

export const remove = async (id: string): Promise<void> => {
  await api.delete(`/plans/${id}`);
};
