import type { ModuleWithheld } from './plan';
import api, { API_BASE_URL, applySession, clearSession, enterSupportMode, withLock } from './client';
import type { FactorChallenge } from './mfa';

/** 027 (MVP v1.22 §25 P11): an organisation's lifecycle status and the banner it earns for a user. */
export type TenantStatus = 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled' | 'deleted';
export type TenantBanner = 'past_due' | 'suspended' | 'cancelled' | 'trial' | 'trial_ended';

/** 028: the plan a clinic is on, as the session carries it. */
export interface PlanBrief {
  id: string;
  code: string;
  name: string;
  name_ar: string;
}

export interface AuthUser {
  id: string;
  /** 064 (owner 2026-12-30): the sign-in name, and the e-mail when the clinic holds one (`null` without it). */
  username?: string | null;
  email: string | null;
  first_name: string;
  last_name: string;
  organization_id: string;
  /** 047 (MVP v1.45 §6 rule 35): the branch being worked in — the header's switcher, else `default_branch_id`. */
  branch_id: string;
  /** 047: the account's default branch (set from the session's `branch_id` when it arrives). */
  default_branch_id?: string;
  /** 047: the branches the member may switch to (every active one with `branches:access_all`); absent on an older session. */
  branches?: { id: string; name: string; name_ar: string | null; is_main: boolean }[];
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
  organization?: { id: string; name: string; name_ar: string | null; /** 027: lifecycle status and the banner this user should see. */ status?: TenantStatus; banner?: TenantBanner | null; voice_dictation_enabled?: boolean; /** 028: the clinic's plan and the end of its trial. */ plan?: PlanBrief | null; trial_ends_at?: string | null; trial_days_left?: number | null; /** 022: ISO currency code of the organisation (absent on older sessions - billing views fall back to SAR). */ currency?: string; /** 022 R12: the tax number printed on invoices and receipts. */ tax_id?: string | null; /** The clinic's own details, printed at the foot of an invoice (a blank field prints nothing). */ address?: string | null; phone?: string | null; payment_instructions?: string | null; /** #466: the Arabic variant of each, printed by an Arabic document. */ address_ar?: string | null; payment_instructions_ar?: string | null } | null;
  /** 021 US18 (MVP v1.16 §6 rule 13): where the user's photo is read, or `null` without one. */
  avatar_url?: string | null;
  employee_number?: string | null;
  default_room_id?: string | null;
  /** 021 US16 (FR-104): the default room by name, for the dashboard's *My card* (absent on older sessions). */
  default_room?: { id: string; name: string } | null;
  /** 028 (§6 rule 23): the modules this clinic's plan entitles it to; absent on an older session = everything. */
  modules?: string[];
  /**
   * #47: pairs the user's roles grant that the plan removes from the payload. The control is shown disabled with its reason
   * rather than left out, because a missing control is indistinguishable from a broken screen (absent on an older session).
   */
  withheld_permissions?: string[];
  /** 028: record modules the plan does not include — existing records stay readable, changes are refused. */
  read_only_modules?: string[];
  /**
   * 079 WP-24 T140-01: why each read-only module is read-only, for the ones a purchase would not fix - the specialty, an override, a switch. Absent on an
   * older session, and on a module withheld only by the plan.
   */
  withheld_modules?: Record<string, ModuleWithheld>;
  /** 028: entitled modules plus sub-features (e.g. `dental.perio.3d`). */
  features?: string[];
  /** 028 (§6 rule 22): whether this user has a second factor and whether one is required of them. */
  mfa?: { enrolled: boolean; required: boolean };
  /** What the installation's profile offers. `mfa: false` on a local installation, where there is no second factor at all. */
  capabilities?: { mfa: boolean };
  /** 028 (P47, P51): present only in a support session - who is acting as this user, how, and until when. */
  support_session?: { id: string; mode: 'read_only' | 'full'; operator_name: string; ends_at: string };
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
export const openSession = (payload: SessionPayload): LoginResult => {
  applySession(payload.token, payload.expires_in);
  return { user: payload.user, support: payload.support };
};

export const isChallengePayload = (data: unknown): data is FactorChallenge => typeof data === 'object' && data !== null && 'challenge' in data;

/**
 * 034 (MVP v1.30 §6 rule 27): a complete sign-in on another clinic's address opens no session there — the answer is a
 * hand-over to the user's own address, where `/auth/handoff` redeems it.
 */
export interface Handoff {
  handoff: { url: string; expires_in: number };
}

export const isHandoff = (data: unknown): data is Handoff => typeof data === 'object' && data !== null && 'handoff' in data;

/** Leaves for the user's own address (a full page load — that address has its own session). */
export const followHandoff = (handoff: Handoff) => window.location.assign(handoff.handoff.url);

/** 035 (MVP v1.31 §6 rules 29–30): one of the person's clinics, as the chooser and *Switch clinic* show it. */
export interface MembershipChoice {
  user_id: string;
  organization: { id: string; name: string; name_ar: string | null; slug: string; has_logo: boolean; status: string };
  roles: string[];
  current?: boolean;
}

/** 035 (§6 rule 29): several clinics and none to open by itself — the person chooses (single use, 5 minutes). */
export interface ClinicChoice {
  choose: { token: string; expires_in: number; memberships: MembershipChoice[] };
}

export const isChoice = (data: unknown): data is ClinicChoice => typeof data === 'object' && data !== null && 'choose' in data;

/**
 * Owner 2026-10-24 (MVP v1.39 §6 rule 34): a first-time password from the operator console opens no session — it answers a
 * single-use token for the set-password step, where the person chooses their own.
 */
export interface PasswordChange {
  password_change: { token: string; expires_in: number };
}

export const isPasswordChange = (data: unknown): data is PasswordChange => typeof data === 'object' && data !== null && 'password_change' in data;

type SignInAnswer = LoginResult | FactorChallenge | Handoff;
const answerOf = (data: SessionPayload | FactorChallenge | Handoff): SignInAnswer => (isChallengePayload(data) || isHandoff(data) ? data : openSession(data));

/**
 * 028 (rule 22): a correct password earns either the session or — for a user with a second factor — a challenge.
 *
 * `remember` is the *keep me signed in* box: a preference for how long this device's session lives (12 h idle / 30 days
 * against 1 h / 12 h). It never stands in for the second factor — an account with one is asked for its code either way.
 */
/**
 * 064 (owner 2026-12-30): the identifier is the person's sign-in name (or their e-mail — the server accepts both, so nobody
 * who signed in with an address has to change anything).
 */
export const login = async (identifier: string, password: string, remember = false): Promise<SignInAnswer | ClinicChoice | PasswordChange> => {
  const data = (await api.post<SessionPayload | FactorChallenge | Handoff | ClinicChoice | PasswordChange>('/auth/login', { identifier, password, remember_me: remember })).data;
  return isChoice(data) || isPasswordChange(data) ? data : answerOf(data);
};

/** `POST /auth/choose` (035): the chosen clinic — the ordinary sign-in of that membership follows (factor, hand-over). */
export const chooseMembership = async (token: string, userId: string): Promise<SignInAnswer> =>
  answerOf((await api.post<SessionPayload | FactorChallenge | Handoff>('/auth/choose', { token, user_id: userId }, { headers: { 'X-Requested-With': 'clinic-web' } })).data);

/** `GET /auth/memberships` (035): the person's clinics for the account menu. */
export const memberships = async (): Promise<MembershipChoice[]> => (await api.get<MembershipChoice[]>('/auth/memberships')).data;

/** `POST /auth/switch` (035, §6 rule 30): another of the person's clinics — this browser's session ends. */
export const switchMembership = async (userId: string): Promise<SignInAnswer> =>
  answerOf((await api.post<SessionPayload | FactorChallenge | Handoff>('/auth/switch', { user_id: userId }, { headers: { 'X-Requested-With': 'clinic-web' } })).data);

/** `POST /auth/factor/verify`: the second step of a sign-in — an authenticator code or a recovery code. */
export const verifyFactor = async (challengeToken: string, input: { code: string } | { recovery_code: string }): Promise<LoginResult | Handoff> => {
  const data = (await api.post<SessionPayload | Handoff>('/auth/factor/verify', { challenge_token: challengeToken, ...input })).data;
  return isHandoff(data) ? data : openSession(data);
};

/**
 * `POST /auth/factor/confirm` with a challenge: the first code activates the factor and the session opens — the caller
 * shows the recovery codes first and signs in afterwards (`result` is only handed to the auth context then).
 */
export const confirmFactorSetup = async (challengeToken: string, code: string): Promise<{ result: LoginResult | Handoff; recovery_codes: string[] }> => {
  const data = (await api.post<(SessionPayload | Handoff) & { recovery_codes: string[] }>('/auth/factor/confirm', { challenge_token: challengeToken, code })).data;
  return { result: isHandoff(data) ? { handoff: data.handoff } : openSession(data), recovery_codes: data.recovery_codes };
};

/** `POST /auth/handoff/redeem` (034): the code from the address fragment opens the session on this address. */
export const redeemHandoff = async (code: string): Promise<LoginResult> =>
  openSession((await api.post<SessionPayload>('/auth/handoff/redeem', { code }, { headers: { 'X-Requested-With': 'clinic-web' } })).data);

/** `POST /auth/handoff/peek` (todo-later 652): who the code would sign in on this address - nothing is spent, no session opens. */
export const peekHandoff = async (code: string): Promise<{ name: string; name_ar: string | null; email: string }> =>
  (await api.post<{ name: string; name_ar: string | null; email: string }>('/auth/handoff/peek', { code }, { headers: { 'X-Requested-With': 'clinic-web' } })).data;

/** 026 (R1/R4): reads the session from the `clinic_rt` cookie — called once on load and by the proactive timer.
 * Under the refresh lock (final walk 2026-10-23), like every other refresh: concurrent restores rotate one at a time. */
export const refresh = async (): Promise<LoginResult> =>
  withLock(async () =>
    openSession((await api.post<SessionPayload>('/auth/refresh', undefined, { headers: { 'X-Requested-With': 'clinic-web' } })).data));

export const logout = async (all = false): Promise<void> => {
  try {
    await api.post('/auth/logout', { all }, { headers: { 'X-Requested-With': 'clinic-web' } });
  } finally {
    clearSession();
  }
};

/**
 * 028 (P47): trades the console's one-time hand-off code for a support session - the acted-as user's payload and a token
 * that ends with the session. The token goes to this tab's memory only (`enterSupportMode`): no cookie, no refresh.
 */
export const exchangeSupportCode = async (code: string): Promise<LoginResult> => {
  const payload = (await api.post<SessionPayload>('/auth/support-session', { code })).data;
  enterSupportMode(payload.token, payload.expires_in);
  return { user: payload.user, support: payload.support };
};

/** The support token ends its own session (the banner's *End session*). */
export const endSupportSession = async (): Promise<void> => {
  try {
    await api.post('/auth/support-session/end');
  } finally {
    clearSession();
  }
};

/**
 * 079 (#531): the offline reset on a clinic's own machine - the installation's recovery code instead of an e-mailed link. Answers the code that replaced
 * the one used, which the person has to write down: the used code stops working. The route exists on the local profile only.
 */
export interface RecoveryResetResult {
  new_code: string;
  code_file: string;
  email: string;
}

export const resetWithRecoveryCode = async (code: string, newPassword: string): Promise<RecoveryResetResult> =>
  (await api.post<RecoveryResetResult>('/auth/recovery-code', { code, newPassword })).data;

export const forgotPassword = async (email: string): Promise<void> => {
  await api.post('/auth/forgot-password', { email });
};

/** 015 R4: an active account comes back signed in (the login payload); an inactive one gets `null`. */
export const resetPassword = async (token: string, newPassword: string): Promise<LoginResult | FactorChallenge | null> => {
  const data = (await api.post<SessionPayload | FactorChallenge | null>('/auth/reset-password', { token, newPassword })).data;
  if (!data) return null;
  return isChallengePayload(data) ? data : openSession(data);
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
  /** 064: the sign-in name, and the e-mail when the clinic holds one. */
  username?: string | null;
  email: string | null;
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
/** Development only (owner request 2026-10-24): *Skip for now* on the authenticator set-up step — the dev router's route. */
export const skipFactorSetupDev = async (challengeToken: string): Promise<LoginResult> =>
  openSession((await api.post<SessionPayload>('/dev/skip-factor-setup', { challenge_token: challengeToken })).data);

export const quickLogin = async (userId: string): Promise<LoginResult> =>
  openSession((await api.post<SessionPayload>('/dev/quick-login', { user_id: userId })).data);

/** 027: the organisation's status and this user's banner (the banner polls it and re-reads it after a refused change). */
export interface TenantStatusResult {
  organization: { id: string; status: TenantStatus; banner: TenantBanner | null; plan?: PlanBrief | null; trial_ends_at?: string | null; trial_days_left?: number | null };
  modules?: string[];
  read_only_modules?: string[];
  /** 079 WP-24 T140-01: the same map the session carries - why each read-only module is read-only. */
  withheld_modules?: Record<string, ModuleWithheld>;
  features?: string[];
  /** 028 US14: critical announcements that reach this user, in their language (the status bar shows them until the window ends). */
  announcements?: { id: string; title: string; body: string; ends_at: string }[];
}

/**
 * 079 (#358): what this installation is, asked before anyone signs in - a trial and a self-service sign-up, or one clinic's
 * own machine. The sign-in screen offers *start a free trial* only where the installation has one: on a clinic's own
 * machine the sign-up route is refused, so the link would lead to a page that cannot work.
 */
export interface InstallationFacts {
  profile: 'hosted' | 'local';
  trial: boolean;
  signup: boolean;
  /**
   * #754: this installation may sign people in with Google - the hosted web build with an OAuth client configured. Absent or false
   * means the button is not offered, which is the same answer a clinic's own machine gives: its routes refuse Google there.
   */
  google_sign_in?: boolean;
  /**
   * 079 (#531): the local profile's recovery code file, so the *forgot password* screen can say where the code is. Absent on the hosted build, which
   * sends a link instead.
   */
  recovery_code_file?: string;
}

export const installation = async (): Promise<InstallationFacts> => (await api.get<InstallationFacts>('/auth/installation')).data;

/**
 * #754: where *Continue with Google* goes. A full page navigation, not a request: the API answers with a redirect to Google and,
 * on the way back, sets the ordinary session cookie. `remember` carries the *keep me signed in* box into that session.
 */
export const googleStartUrl = (remember: boolean): string => `${API_BASE_URL}/auth/google/start${remember ? '?remember=1' : ''}`;

export const tenantStatus = async (): Promise<TenantStatusResult> => (await api.get<TenantStatusResult>('/auth/status')).data;
