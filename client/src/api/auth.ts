import api from './client';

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
  organization?: { id: string; name: string; name_ar: string | null; voice_dictation_enabled?: boolean; /** 022: ISO currency code of the organisation (absent on older sessions - billing views fall back to SAR). */ currency?: string; /** 022 R12: the tax number printed on invoices and receipts. */ tax_id?: string | null } | null;
  /** 021 US18 (MVP v1.16 §6 rule 13): where the user's photo is read, or `null` without one. */
  avatar_url?: string | null;
  employee_number?: string | null;
  default_room_id?: string | null;
  /** 021 US16 (FR-104): the default room by name, for the dashboard's *My card* (absent on older sessions). */
  default_room?: { id: string; name: string } | null;
}

/** Spec §6 Authentication Flow: short-lived access token + revocable refresh token. */
export interface TokenPair {
  token: string;
  refresh_token: string;
  expires_in: number;
}

export interface LoginResult extends TokenPair {
  user: AuthUser;
}

export const login = async (email: string, password: string): Promise<LoginResult> =>
  (await api.post<LoginResult>('/auth/login', { email, password })).data;

export const refresh = async (refreshToken: string): Promise<TokenPair> =>
  (await api.post<TokenPair>('/auth/refresh', { refresh_token: refreshToken })).data;

export const logout = async (refreshToken: string | null, all = false): Promise<void> => {
  await api.post('/auth/logout', { refresh_token: refreshToken ?? undefined, all });
};

export const forgotPassword = async (email: string): Promise<void> => {
  await api.post('/auth/forgot-password', { email });
};

/** 015 R4: an active account comes back signed in (the login payload); an inactive one gets `null`. */
export const resetPassword = async (token: string, newPassword: string): Promise<LoginResult | null> =>
  (await api.post<LoginResult | null>('/auth/reset-password', { token, newPassword })).data;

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
  (await api.post<LoginResult>('/dev/quick-login', { user_id: userId })).data;
