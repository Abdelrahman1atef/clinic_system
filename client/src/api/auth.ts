import api, { applySession, clearSession } from './client';

/** 027 (MVP v1.22 §25 P11): an organisation's lifecycle status and the banner it earns for a user. */
export type TenantStatus = 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
export type TenantBanner = 'past_due' | 'suspended' | 'cancelled';

export interface AuthUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  organization_id: string;
  branch_id: string;
  is_provider?: boolean;
  /** Role slugs (spec §6). */
  roles: string[];
  /** Effective grants as `resource:action` (spec §20); the API re-checks every request. */
  permissions: string[];
  /** 013 R6: scope of each grant (`all` / `own` / `summary` / `financial`), keyed like `permissions`.
   * Absent on sessions stored before 013 — `canFully` then falls back to the approver roles. */
  scopes?: Record<string, string>;
  /** 014 (MVP v1.6 §6 rule 9): the user's remembered interface choices; read through `preferences/store`. */
  preferences?: Record<string, unknown>;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  phone?: string | null;
  specialty?: string | null;
  /**
   * 021 US17: the organisation's name for the top bar (absent on sessions stored before 021).
   * US10 (FR-070): `voice_dictation_enabled` gates the perio dictation control; `undefined` on an older session
   * reads as `false`.
   */
  organization?: { id: string; name: string; name_ar: string | null; /** 027: lifecycle status and the banner this user should see. */ status?: TenantStatus; banner?: TenantBanner | null; voice_dictation_enabled?: boolean; /** 022: ISO currency code of the organisation (absent on older sessions - billing views fall back to SAR). */ currency?: string; /** 022 R12: the tax number printed on invoices and receipts. */ tax_id?: string | null } | null;
  /** 021 US18 (MVP v1.16 §6 rule 13): where the user's photo is read, or `null` without one. */
  avatar_url?: string | null;
  employee_number?: string | null;
  default_room_id?: string | null;
  /** 021 US16 (FR-104): the default room by name, for the dashboard's *My card* (absent on older sessions). */
  default_room?: { id: string; name: string } | null;
}

/** 026 (D19, FR-056): phone / WhatsApp / e-mail — any may be absent; `null` when nothing is configured. */
export interface SupportContact {
  phone?: string;
  whatsapp?: string;
  email?: string;
}

/** 026 (R1): the refresh token travels only in the `clinic_rt` cookie, never in this payload. */
export interface SessionPayload {
  token: string;
  expires_in: number;
  user: AuthUser;
  support: SupportContact | null;
}

export interface LoginResult {
  user: AuthUser;
  support: SupportContact | null;
}

/** Stores the access token in memory (026 R4) and returns the rest of the payload. */
const openSession = (payload: SessionPayload): LoginResult => {
  applySession(payload.token, payload.expires_in);
  return { user: payload.user, support: payload.support };
};

export const login = async (email: string, password: string): Promise<LoginResult> =>
  openSession((await api.post<SessionPayload>('/auth/login', { email, password })).data);

/** 026 (R1/R4): reads the session from the `clinic_rt` cookie — called once on load and by the proactive timer. */
export const refresh = async (): Promise<LoginResult> =>
  openSession((await api.post<SessionPayload>('/auth/refresh', undefined, { headers: { 'X-Requested-With': 'clinic-web' } })).data);

export const logout = async (all = false): Promise<void> => {
  try {
    await api.post('/auth/logout', { all }, { headers: { 'X-Requested-With': 'clinic-web' } });
  } finally {
    clearSession();
  }
};

export const forgotPassword = async (email: string): Promise<void> => {
  await api.post('/auth/forgot-password', { email });
};

/** 015 R4: an active account comes back signed in (the login payload); an inactive one gets `null`. */
export const resetPassword = async (token: string, newPassword: string): Promise<LoginResult | null> => {
  const data = (await api.post<SessionPayload | null>('/auth/reset-password', { token, newPassword })).data;
  return data ? openSession(data) : null;
};

/** 026 (FR-005a): the signed-in user changes their own password; keeps this session, ends every other one. */
export const changePassword = async (currentPassword: string, newPassword: string): Promise<LoginResult> =>
  openSession(
    (await api.post<SessionPayload>('/auth/change-password', { current_password: currentPassword, new_password: newPassword })).data
  );

/**
 * Development only (server `DEV_QUICK_LOGIN`): an active account the sign-in page offers for one-click sign-in.
 * Used solely by components/auth/DevQuickLogin, which production builds never include.
 */
export interface QuickLoginUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  /** Role slugs, system roles first (owner … accountant). */
  roles: string[];
  organization: { id: string; name: string; name_ar: string | null };
  branch: { id: string; name: string; name_ar: string | null };
}

/** Development only: active accounts by organisation, role, name. Fails (404) when the server does not offer it. */
export const quickLoginUsers = async (): Promise<QuickLoginUser[]> =>
  (await api.get<QuickLoginUser[]>('/dev/quick-login/users')).data;

/** Development only: signs the account in without a password — the same payload as `login`. */
export const quickLogin = async (userId: string): Promise<LoginResult> =>
  openSession((await api.post<SessionPayload>('/dev/quick-login', { user_id: userId })).data);

/** 027: the organisation's status and this user's banner (the banner polls it and re-reads it after a refused change). */
export const tenantStatus = async (): Promise<{ organization: { id: string; status: TenantStatus; banner: TenantBanner | null } }> =>
  (await api.get<{ organization: { id: string; status: TenantStatus; banner: TenantBanner | null } }>('/auth/status')).data;
