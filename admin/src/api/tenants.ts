import api from './client';
import type { Assignment } from './registry';
import type { AuditPage } from './audit';
import type { LimitKey, PlanLimits } from './plans';

export type TenantStatus = 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled' | 'deleted';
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
  /** 028 US11: the clinic's specialties, primary first. */
  specialties?: Assignment[];
  status_changed_at: string | null;
  /** 028: why the status is what it is (an operator, or the trial running out) and the trial's end. */
  status_cause?: 'operator' | 'trial_ended';
  trial_ends_at?: string | null;
  trial_days_left?: number | null;
  /** 028 (P46): what the clinic lets support do - shown on the Support access tab. */
  support_access?: 'allowed_with_notice' | 'approval_required' | 'off';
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
  /** 028 (T054): clinics at 80 % or more of a limit (`near`) and at or over one (`over`); overrides ending within 14 days. */
  limits?: { near: number; over: number };
  overrides_ending?: number;
  leads?: { new_7d: number; due_anonymisation: number };
  /** 028 (T062): clinics whose trial ends within 7 days. */
  trials_ending?: number;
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
  /** 028 (rule 22): `on` once enrolled, `required` while one is still owed, else `off`. */
  factor?: 'on' | 'required' | 'off';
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

/** 028 (FR-035): clears a clinic user's second factor — support or an owner, a reason and a fresh code. */
export const resetStaffFactor = async (tenantId: string, userId: string, reason: string): Promise<void> => {
  await api.post(`/tenants/${tenantId}/users/${userId}/factor-reset`, { reason });
};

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
  /** 044 (audit MSG-01): only in the answer to saving a hand-connected WhatsApp number. */
  webhook?: ChannelWebhook | null;
}

/** 044 (MVP v1.42 §25 P20): where a hand-connected number's own Meta app posts its webhooks. */
export interface ChannelWebhook {
  url: string;
  verify_token: string;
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

export const channelWebhook = async (id: string, channel: ChannelName): Promise<ChannelWebhook> =>
  (await api.get<ChannelWebhook>(`/tenants/${id}/channels/${channel}/webhook`)).data;

export const verifyChannel = async (id: string, channel: ChannelName): Promise<ChannelSetting> =>
  (await api.post<ChannelSetting>(`/tenants/${id}/channels/${channel}/verify`, {})).data;

export const disableChannel = async (id: string, channel: ChannelName, reason: string): Promise<ChannelSetting> =>
  (await api.post<ChannelSetting>(`/tenants/${id}/channels/${channel}/disable`, { reason })).data;

export const platformDefault = async (id: string, channel: ChannelName, enabled: boolean, reason: string): Promise<ChannelSetting> =>
  (await api.post<ChannelSetting>(`/tenants/${id}/channels/${channel}/platform-default`, { enabled, reason })).data;

export interface CreateTenantInput {
  organization: { name: string; name_ar: string | null; slug: string; type: TenantType; country: string; currency: string; timezone: string; locale: 'ar' | 'en' };
  branch: { name: string; code: string; country: string };
  /**
   * `temporary_password` (v1.39 §25 rule P61): a first-time password instead of the e-mailed set-password link. `is_provider` (049,
   * MVP v1.47 §5 SR8): the Owner also treats patients.
   */
  owner: { first_name: string; last_name: string; email: string; temporary_password?: string; is_provider?: boolean };
  /** 028: start as a trial (ends after TRIAL_DAYS) and/or on an explicit plan. */
  trial?: boolean;
  plan_id?: string;
  /** 028 US12 (FR-057): the lead the clinic is made from - linked once the clinic exists. */
  lead_id?: string;
}

/** Creates a clinic complete; its Owner gets a set-password link by e-mail. A fresh authenticator code is required. */
/** How the new Owner signs in the first time (v1.39 §25 rule P61). */
export type FirstSignIn = 'set_password_link' | 'temporary_password';

export const create = async (input: CreateTenantInput): Promise<{ tenant: TenantDetail; owner: { id: string; email: string; first_sign_in?: FirstSignIn } }> => {
  const data = (await api.post<{ tenant: { tenant: TenantDetail }; owner: { id: string; email: string; first_sign_in?: FirstSignIn } }>('/tenants', input)).data;
  return { tenant: data.tenant.tenant, owner: data.owner };
};

/** Extends a trial by `days` (1-90) or to a date; also brings an ended trial back to trialing. */
export const extendTrial = async (id: string, input: { days?: number; ends_at?: string }, reason: string): Promise<TenantDetail> =>
  (await api.post<{ tenant: TenantDetail }>(`/tenants/${id}/extend-trial`, { ...input, reason })).data.tenant;

/** Activates a trial clinic on a plan; a fresh authenticator code is asked for first. */
export const activate = async (id: string, planId: string, reason: string): Promise<TenantDetail> =>
  (await api.post<{ tenant: TenantDetail }>(`/tenants/${id}/activate`, { plan_id: planId, reason })).data.tenant;

/** Assigns a plan with a reason; a fresh authenticator code is asked for first. */
export const assignPlan = async (id: string, planId: string, reason: string): Promise<{ plan: { id: string; code: string; name: string; name_ar: string }; history_entry: PlanChange | null }> =>
  (await api.put<{ plan: { id: string; code: string; name: string; name_ar: string }; history_entry: PlanChange | null }>(`/tenants/${id}/plan`, { plan_id: planId, reason })).data;

// ---- limits and overrides (028 US4, MVP v1.23 §25 P35–P36) ---------------------------------------------------------------

export interface LimitOverride {
  limit_key: LimitKey;
  /** `null` = unlimited while the override lasts. */
  value: number | null;
  reason: string;
  ends_at: string;
  set_by: string;
}

/** `GET /tenants/:id/limits`: what the plan says, what applies now (an override wins), what the clinic uses. */
export interface TenantLimits {
  effective: PlanLimits;
  plan: PlanLimits;
  usage: Record<LimitKey, number>;
  overrides: LimitOverride[];
}

export const limits = async (id: string): Promise<TenantLimits> => (await api.get<TenantLimits>(`/tenants/${id}/limits`)).data;

/** Sets (or replaces) an override with a reason and an end date; a fresh authenticator code is asked for first. */
export const setLimitOverride = async (id: string, limit: LimitKey, input: { value: number | null; reason: string; ends_at: string }): Promise<LimitOverride> =>
  (await api.put<LimitOverride>(`/tenants/${id}/limits/${limit}`, input)).data;

export const removeLimitOverride = async (id: string, limit: LimitKey, reason: string): Promise<void> => {
  await api.delete(`/tenants/${id}/limits/${limit}`, { data: { reason } });
};

/** An override of a limit or a feature that ends soon (the overview list). */
export interface EndingOverride {
  kind: 'limit' | 'feature';
  organization_id: string;
  organization_name: string;
  key: string;
  value: number | null;
  enabled: boolean | null;
  reason: string;
  ends_at: string;
}

export const endingOverrides = async (days = 14): Promise<EndingOverride[]> => (await api.get<EndingOverride[]>('/overrides/ending', { params: { days } })).data;
