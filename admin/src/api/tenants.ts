import api from './client';
import type { AuditPage } from './audit';

export type TenantStatus = 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
export type TenantType = 'dental_clinic' | 'clinic' | 'medical_center' | 'hospital' | 'group';

export interface TenantRow {
  id: string;
  name: string;
  name_ar: string | null;
  slug: string;
  type: TenantType;
  country: string;
  status: TenantStatus;
  branches: number;
  active_users: number;
  patients: number;
  messages_month: number;
  storage_bytes: number;
  created_at: string;
  last_activity_at: string | null;
}

export interface TenantDetail extends TenantRow {
  email: string | null;
  phone: string | null;
  currency: string | null;
  timezone: string | null;
  locale: string | null;
  subscription_plan: string | null;
  status_changed_at: string | null;
  owners: Array<{ name: string; email: string }>;
}

export interface Overview {
  by_status: Record<TenantStatus, number>;
  created_7d: number;
  created_30d: number;
  messages_today: { whatsapp: number; sms: number; email: number };
  queues: Record<string, { waiting: number; active: number; delayed: number; failed: number }>;
  errors_last_hour: number;
}

export interface TenantList {
  items: TenantRow[];
  total: number;
  page: number;
  page_size: number;
}

export interface TenantQuery {
  q?: string;
  status?: TenantStatus | '';
  type?: TenantType | '';
  country?: string;
  page?: number;
}

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  roles: string[];
  status: string;
  last_login_at: string | null;
  locked: boolean;
}

export interface BranchRow {
  id: string;
  name: string;
  name_ar: string | null;
  code: string;
  country: string;
  is_main: boolean;
  status: string;
}

export interface UsageRow {
  date: string;
  users: number;
  active_users: number;
  providers: number;
  branches: number;
  patients: number;
  appointments: number;
  messages_whatsapp: number;
  messages_sms: number;
  messages_email: number;
  documents: number;
  storage_bytes: number;
}

export interface StatusChange {
  from_status: TenantStatus | null;
  to_status: TenantStatus;
  reason: string;
  admin: { id: string; name: string } | null;
  created_at: string;
}

const clean = (q: TenantQuery): Record<string, string | number> =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string | number>;

export const overview = async (): Promise<Overview> => (await api.get<Overview>('/overview')).data;

export const list = async (query: TenantQuery): Promise<TenantList> => (await api.get<TenantList>('/tenants', { params: clean(query) })).data;

export const exportCsv = async (query: TenantQuery): Promise<Blob> =>
  (await api.get<Blob>('/tenants', { params: { ...clean(query), format: 'csv' }, responseType: 'blob' })).data;

export const detail = async (id: string): Promise<TenantDetail> => (await api.get<{ tenant: TenantDetail }>(`/tenants/${id}`)).data.tenant;

export const staff = async (id: string): Promise<{ by_role: Record<string, number>; items: StaffMember[] }> =>
  (await api.get<{ by_role: Record<string, number>; items: StaffMember[] }>(`/tenants/${id}/staff`)).data;

export const branches = async (id: string): Promise<BranchRow[]> => (await api.get<{ items: BranchRow[] }>(`/tenants/${id}/branches`)).data.items;

export const usage = async (id: string, from?: string, to?: string): Promise<UsageRow[]> =>
  (await api.get<{ items: UsageRow[] }>(`/tenants/${id}/usage`, { params: { from, to } })).data.items;

export const statusHistory = async (id: string): Promise<StatusChange[]> =>
  (await api.get<{ items: StatusChange[] }>(`/tenants/${id}/status-history`)).data.items;

export const audit = async (id: string, page = 1): Promise<AuditPage> => (await api.get<AuditPage>(`/tenants/${id}/audit-logs`, { params: { page } })).data;

export type LifecycleAction = 'suspend' | 'reactivate' | 'cancel';

/** Suspend, reactivate or cancel a clinic; the reason is required and a fresh authenticator code is asked for first. */
export const changeStatus = async (id: string, action: LifecycleAction, reason: string): Promise<TenantDetail> =>
  (await api.post<{ tenant: TenantDetail }>(`/tenants/${id}/${action}`, { reason })).data.tenant;
