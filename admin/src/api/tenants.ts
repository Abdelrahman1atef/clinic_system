import api from './client';
import type { AuditPage } from './audit';
import type { PlanLimits } from './plans';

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
  plan: { id: string; code: string; name: string; name_ar: string; limits: PlanLimits } | null;
  plan_history: PlanChange[];
  status_changed_at: string | null;
  owners: Array<{ name: string; email: string }>;
}

/** One row of a clinic's plan history (028 US3). */
export interface PlanChange {
  id: string;
  from_plan_id: string | null;
  to_plan_id: string;
  from_plan: { code: string; name: string; name_ar: string } | null;
  to_plan: { code: string; name: string; name_ar: string };
  reason: string;
  note: string | null;
  admin_name: string | null;
  created_at: string;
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

/** 028 (T036): one module or sub-feature of the clinic with what decides it. */
export interface FeatureRow {
  key: string;
  kind: 'essential' | 'records' | 'tool' | 'sub_feature';
  entitled: boolean;
  read_only: boolean;
  sources: { essential: boolean; plan: boolean; override: 'on' | 'off' | null; override_ends_at: string | null; specialty: boolean; flag: boolean | null };
}

export const features = async (id: string): Promise<FeatureRow[]> => (await api.get<FeatureRow[]>(`/tenants/${id}/features`)).data;

export const usage = async (id: string, from?: string, to?: string): Promise<UsageRow[]> =>
  (await api.get<{ items: UsageRow[] }>(`/tenants/${id}/usage`, { params: { from, to } })).data.items;

export const statusHistory = async (id: string): Promise<StatusChange[]> =>
  (await api.get<{ items: StatusChange[] }>(`/tenants/${id}/status-history`)).data.items;

export const audit = async (id: string, page = 1): Promise<AuditPage> => (await api.get<AuditPage>(`/tenants/${id}/audit-logs`, { params: { page } })).data;

export type LifecycleAction = 'suspend' | 'reactivate' | 'cancel';

/** Suspend, reactivate or cancel a clinic; the reason is required and a fresh authenticator code is asked for first. */
export const changeStatus = async (id: string, action: LifecycleAction, reason: string): Promise<TenantDetail> =>
  (await api.post<{ tenant: TenantDetail }>(`/tenants/${id}/${action}`, { reason })).data.tenant;


export type ChannelName = 'whatsapp' | 'sms' | 'email';
export type ChannelStatus = 'not_connected' | 'connected' | 'error' | 'disabled' | 'platform_default';

/** A clinic's channel as the console sees it — a hint at most, never a credential (write-only). */
export interface ChannelSetting {
  channel: ChannelName;
  provider: string;
  connection: 'embedded_signup' | 'manual' | null;
  status: ChannelStatus;
  sender: string | null;
  reply_to: string | null;
  whatsapp_phone_number_id: string | null;
  whatsapp_business_account_id: string | null;
  credentials_hint: string | null;
  verified_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
}

export interface ChannelCredentialsInput {
  provider: 'meta' | 'http' | 'smtp';
  sender?: string | null;
  reply_to?: string | null;
  whatsapp_business_account_id?: string | null;
  whatsapp_phone_number_id?: string | null;
  credentials: Record<string, string | number>;
}

export const channels = async (id: string): Promise<ChannelSetting[]> => (await api.get<{ items: ChannelSetting[] }>(`/tenants/${id}/channels`)).data.items;

export const saveChannel = async (id: string, channel: ChannelName, input: ChannelCredentialsInput): Promise<ChannelSetting> =>
  (await api.put<ChannelSetting>(`/tenants/${id}/channels/${channel}`, input)).data;

export const verifyChannel = async (id: string, channel: ChannelName): Promise<ChannelSetting> =>
  (await api.post<ChannelSetting>(`/tenants/${id}/channels/${channel}/verify`, {})).data;

export const disableChannel = async (id: string, channel: ChannelName, reason: string): Promise<ChannelSetting> =>
  (await api.post<ChannelSetting>(`/tenants/${id}/channels/${channel}/disable`, { reason })).data;

export const platformDefault = async (id: string, channel: ChannelName, enabled: boolean, reason: string): Promise<ChannelSetting> =>
  (await api.post<ChannelSetting>(`/tenants/${id}/channels/${channel}/platform-default`, { enabled, reason })).data;

export interface CreateTenantInput {
  organization: { name: string; name_ar: string | null; slug: string; type: TenantType; country: string; currency: string; timezone: string; locale: 'ar' | 'en' };
  branch: { name: string; code: string; country: string };
  owner: { first_name: string; last_name: string; email: string };
}

/** Creates a clinic complete; its Owner gets a set-password link by e-mail. A fresh authenticator code is required. */
export const create = async (input: CreateTenantInput): Promise<{ tenant: TenantDetail; owner: { id: string; email: string } }> => {
  const data = (await api.post<{ tenant: { tenant: TenantDetail }; owner: { id: string; email: string } }>('/tenants', input)).data;
  return { tenant: data.tenant.tenant, owner: data.owner };
};

/** Assigns a plan with a reason; a fresh authenticator code is asked for first. */
export const assignPlan = async (id: string, planId: string, reason: string): Promise<{ plan: { id: string; code: string; name: string; name_ar: string }; history_entry: PlanChange | null }> =>
  (await api.put<{ plan: { id: string; code: string; name: string; name_ar: string }; history_entry: PlanChange | null }>(`/tenants/${id}/plan`, { plan_id: planId, reason })).data;
