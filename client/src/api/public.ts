import { solveChallenge, type PowChallenge, type PowSolution } from '@clinic/ui/pow';
import { publicApi, PUBLIC_API_BASE_URL } from './client';
import { isChallengePayload, openSession, type LoginResult, type SessionPayload } from './auth';
import type { FactorChallenge } from './mfa';

/**
 * 031 (MVP v1.26 §26 G21, G23; contracts/public-api.md): the clinic app's calls to `/api/public` — sign-up and, later,
 * invitations. Writes carry the solved bot-check puzzle (`pow`), worked out in the browser in about a second.
 */
export type SpecialtyStatus = 'available' | 'partial' | 'beta' | 'planned' | 'in_development' | 'requested';

export interface PublicSpecialty {
  slug: string;
  name: string;
  name_ar: string;
  status: SpecialtyStatus;
  parent: string | null;
  sort_order: number;
}

/** A specialty a clinic can sign up with today (G21); the others lead to *Request my specialty*. */
export const canSignUpWith = (status: SpecialtyStatus) => status === 'available' || status === 'partial';

export const specialties = async (): Promise<PublicSpecialty[]> => (await publicApi.get<{ specialties: PublicSpecialty[] }>('/specialties')).data.specialties;

/** `GET /signup` — the terms version to send back; refused (404) while sign-up is switched off. */
export const signupOptions = async (): Promise<{ terms_version: string; link_hours: number }> => (await publicApi.get<{ terms_version: string; link_hours: number }>('/signup')).data;

/** A solved puzzle for the next write, or `null` if none could be found (the write is then refused as `pow`). */
export const solvedPow = async (signal?: AbortSignal): Promise<PowSolution | null> =>
  solveChallenge((await publicApi.get<PowChallenge>('/challenge', { signal })).data, { signal });

export interface SignupInput {
  clinic_name: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  password: string;
  country: string;
  city: string;
  specialty: string;
  terms_version: string;
  accept_terms: boolean;
  language: 'ar' | 'en';
  attribution?: Record<string, unknown>;
  /** 049 (MVP v1.47 §5 SR8, §26 G21): "Do you also treat patients?" — the Owner is created a provider. */
  owner_is_provider?: boolean;
}

export const signup = async (input: SignupInput, pow: PowSolution | null): Promise<{ status: 'check_email' | 'sign_in_instead' }> =>
  (await publicApi.post<{ status: 'check_email' | 'sign_in_instead' }>('/signup', { ...input, pow })).data;

export const resendSignup = async (email: string, pow: PowSolution | null): Promise<void> => {
  await publicApi.post('/signup/resend', { email, pow });
};

/**
 * 034 (MVP v1.30 §25 L13): the clinic behind this address, for its sign-in page — the main address answers `main`, a
 * former address name carries `redirect_to`, an unknown or deleted address answers 404 (`unknown_address`, `main_url`).
 */
export type TenantHost = { main: true } | { slug: string; name: string; name_ar: string | null; has_logo: boolean; redirect_to?: string };

export const tenantHost = async (host: string): Promise<TenantHost> => (await publicApi.get<TenantHost>('/tenant-host', { params: { host } })).data;

export const tenantLogoUrl = (slug: string) => `${PUBLIC_API_BASE_URL}/tenant-logo/${encodeURIComponent(slug)}`;

export type VerifyResult = LoginResult | FactorChallenge | { status: 'already_verified' | 'sign_in_instead' };

const isStatus = (data: unknown): data is { status: 'already_verified' | 'sign_in_instead' } =>
  typeof data === 'object' && data !== null && 'status' in data && !('token' in data);

/** `POST /invitations/accept` (§6 rule 25) — the person's own password; a session (cookie set by the API) or a factor challenge. */
export const acceptInvitation = async (token: string, password: string): Promise<LoginResult | FactorChallenge> => {
  const data = (await publicApi.post<SessionPayload | FactorChallenge>('/invitations/accept', { token, password })).data;
  return isChallengePayload(data) ? data : openSession(data);
};

/** 035 (§6 rule 32): `GET /invitations?token=` (the token is in the query: the access log masks it there) — the clinic and whether the person already has an account (nothing spent). */
export interface InvitationInfo {
  organization: { name: string; name_ar: string | null };
  existing_account: boolean;
}

export const invitationInfo = async (token: string): Promise<InvitationInfo> => (await publicApi.get<InvitationInfo>('/invitations', { params: { token } })).data;

/** `POST /signup/verify` — the new Owner's session (kept in memory, the cookie set by the API), a factor challenge, or a status. */
export const verifySignup = async (token: string): Promise<VerifyResult> => {
  const data = (await publicApi.post<SessionPayload | FactorChallenge | { status: 'already_verified' | 'sign_in_instead' }>('/signup/verify', { token })).data;
  if (isChallengePayload(data) || isStatus(data)) return data;
  return openSession(data);
};
