import type { ThemeChoice } from '@clinic/ui';
import api, { applySession, clearSession, refreshAccessToken } from './client';

export type PlatformRole = 'platform_owner' | 'platform_support' | 'platform_finance' | 'platform_viewer';

export interface PlatformAdmin {
  id: string;
  name: string;
  email: string;
  role: PlatformRole;
  status: 'invited' | 'pending_factor' | 'active' | 'deactivated';
  /** 030: the console theme (Light / Dark / System); older servers may omit it — read as System. */
  theme?: ThemeChoice;
}

export interface Challenge {
  challenge: 'code' | 'factor_setup';
  challenge_token: string;
  /** The second steps on offer; `passkey` first when the administrator has one. */
  factors?: Array<'passkey' | 'code'>;
}

export interface SessionResult {
  access_token: string;
  expires_in: number;
  admin: PlatformAdmin;
  recovery_codes?: string[];
  recovery_codes_left?: number;
  /** A code was accepted as recovery under *passkey required*: the console asks to register a passkey. */
  register_passkey?: boolean;
}

const open = (session: SessionResult): SessionResult => {
  applySession(session.access_token, session.expires_in);
  return session;
};

/**
 * #694: with no second step the server answers the session itself instead of a challenge. Both shapes are handled here rather than at the call sites, so
 * a reversal is the server's constant and nothing else - the challenge branch is unchanged.
 */
export type LoginResult = Challenge | SessionResult;

export const isSession = (result: LoginResult): result is SessionResult => 'access_token' in result;

export const login = async (email: string, password: string): Promise<LoginResult> => (await api.post<LoginResult>('/auth/login', { email, password })).data;

export const factorSetup = async (challenge_token: string): Promise<{ otpauth_uri: string; secret: string }> =>
  (await api.post<{ otpauth_uri: string; secret: string }>('/auth/factor/setup', { challenge_token })).data;

export const factorConfirm = async (challenge_token: string, code: string): Promise<SessionResult> =>
  open((await api.post<SessionResult>('/auth/factor/confirm', { challenge_token, code })).data);

export const factorVerify = async (challenge_token: string, input: { code?: string; recovery_code?: string }): Promise<SessionResult> =>
  open((await api.post<SessionResult>('/auth/factor/verify', { challenge_token, ...input })).data);

export const acceptInvite = async (token: string, password: string): Promise<LoginResult> =>
  (await api.post<LoginResult>('/auth/accept-invite', { token, password })).data;

/** 030: the administrator's own console theme. */
export const setTheme = async (theme: ThemeChoice): Promise<{ theme: ThemeChoice }> => (await api.put<{ theme: ThemeChoice }>('/auth/me/theme', { theme })).data;

export const me = async (): Promise<{ admin: PlatformAdmin; recovery_codes_left: number }> =>
  (await api.get<{ admin: PlatformAdmin; recovery_codes_left: number }>('/auth/me')).data;

/** Restores a session from the cookie on load: one silent refresh, then the account. Null when there is no session. */
export const restore = async (): Promise<{ admin: PlatformAdmin; recovery_codes_left: number } | null> => {
  try {
    await refreshAccessToken();
    return await me();
  } catch {
    clearSession({ broadcast: false });
    return null;
  }
};

export const logout = async (): Promise<void> => {
  try {
    await api.post('/auth/logout', undefined, { headers: { 'X-Requested-With': 'clinic-admin' } });
  } finally {
    clearSession();
  }
};

/** #694: with the second factor gone the window is opened by the password, re-entered - not by a code. */
export const stepUp = async (password: string): Promise<{ valid_until: string }> => (await api.post<{ valid_until: string }>('/auth/step-up', { password })).data;

export const changePassword = async (current_password: string, new_password: string): Promise<void> => {
  await api.post('/auth/change-password', { current_password, new_password });
};

export const regenerateRecoveryCodes = async (): Promise<string[]> => (await api.post<{ recovery_codes: string[] }>('/auth/recovery-codes')).data.recovery_codes;
