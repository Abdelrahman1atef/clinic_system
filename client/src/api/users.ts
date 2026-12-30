import api from './client';
import type { Preferences } from '../preferences/store';

export type DocumentAssetKind = 'signature' | 'stamp';
export type DocumentAssetAvailability = Record<DocumentAssetKind, boolean>;
export type DocumentAssetSelection = { use_signature?: boolean; use_stamp?: boolean };
export type DocumentAssetSnapshot = Record<DocumentAssetKind, string | null>;

export const getMyDocumentAssets = async () => (await api.get<DocumentAssetAvailability>('/users/me/document-assets')).data;
export const uploadMyDocumentAsset = async (kind: DocumentAssetKind, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return (await api.put<DocumentAssetAvailability>(`/users/me/document-assets/${kind}`, form)).data;
};
export const removeMyDocumentAsset = async (kind: DocumentAssetKind) =>
  (await api.delete<DocumentAssetAvailability>(`/users/me/document-assets/${kind}`)).data;

export interface UserRole {
  id: string;
  name: string;
  slug: string;
}

/**
 * 064 (owner 2026-12-30): the staff code a member carries *in one branch* — the clinic's own short code, unique inside the
 * branch, and deliberately not `employee_number` (the institution's job number).
 */
export interface StaffCode {
  branch_id: string;
  code: string | null;
}

export interface User {
  id: string;
  /** 064: the sign-in name — the identifier the person types. */
  username?: string | null;
  /** 064: the e-mail is optional now (verification and invitations only); `null` when the clinic holds none. */
  email: string | null;
  /** 064: the code the member carries in each branch they work in. */
  staff_codes?: StaffCode[];
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  /** 047 (MVP v1.45 §6 rule 35): the default branch — always one of `branch_ids`. */
  branch_id?: string;
  /** 047: the branches the member works in. */
  branch_ids?: string[];
  is_provider: boolean;
  specialty?: string | null;
  /** 053 (MVP v1.51 §6, §28 RX3): a provider's licence number — issuing a prescription needs it. */
  license_number?: string | null;
  /** 031: `invited` until the person accepts the e-mailed link. */
  status: 'active' | 'inactive' | 'suspended' | 'invited';
  created_at: string;
  roles: UserRole[];
  /** 021 US18 (MVP v1.16 §6 rule 13): the staff number, unique in the organisation. */
  employee_number?: string | null;
  /** 021 US18: the user's usual room — a room of their branch. */
  default_room_id?: string | null;
  default_room?: { id: string; name: string } | null;
  /** 021 US18: where the photo is read (any signed-in member), or `null` without one. */
  avatar_url?: string | null;
  /** 028 (rule 22): when the user turned the second factor on, or `null` while it is off. */
  mfa_enrolled_at?: string | null;
}

export interface CreateUserInput {
  branch_id: string;
  /** 047 (MVP v1.45 §6 rule 35): the branches the member works in (the default alone when absent). */
  branch_ids?: string[];
  /** 064: the sign-in name (required) and the optional e-mail. */
  username: string;
  email?: string | null;
  password: string;
  first_name: string;
  last_name: string;
  is_provider?: boolean;
  /** Spec §6 rule 3: at least one role. */
  role_ids: string[];
  /** 021 US18: optional staff details (409 when the number is taken, 422 for a room of another branch). */
  employee_number?: string | null;
  /** 064: the staff code in the branch being added to (409 when that branch already carries it). */
  staff_code?: string | null;
  /** 064: one code per branch, when more than one branch is set at once. */
  staff_codes?: StaffCode[];
  default_room_id?: string | null;
  /** 053 (MVP v1.51 §6): a provider's specialty and licence number, printed on prescriptions. */
  specialty?: string | null;
  license_number?: string | null;
}

export const list = async (): Promise<User[]> => (await api.get<User[]>('/users')).data;

export const get = async (id: string): Promise<User> => (await api.get<User>(`/users/${id}`)).data;

export const create = async (input: CreateUserInput): Promise<User> => (await api.post<User>('/users', input)).data;

/** 031 (MVP v1.26 §6 rule 25): invite by e-mail — the person chooses a password from the link. */
export interface InviteInput {
  first_name: string;
  last_name: string;
  /** 064: the sign-in name the invited person will use. */
  username: string;
  email: string;
  role_ids: string[];
  is_provider?: boolean;
}

export const invite = async (input: InviteInput): Promise<User> => (await api.post<User>('/users/invitations', input)).data;

/** A new link for a user still invited (the previous one stops working). */
export const resendInvitation = async (id: string): Promise<{ status: 'sent' }> => (await api.post<{ status: 'sent' }>(`/users/${id}/invitation`)).data;

/** Audit 2026-10-19 (A1-1): `status` deactivates (`inactive`) or reactivates (`active`) a member — an Owner's only by an Owner. */
export type UpdateUserInput = Partial<Omit<CreateUserInput, 'role_ids'>> & { status?: Exclude<User['status'], 'invited'> };

export const update = async (id: string, input: UpdateUserInput): Promise<User> =>
  (await api.put<User>(`/users/${id}`, input)).data;

/** 021 US18 (Users Write): replaces a user's photo — JPEG or PNG, at most 2 MB. */
export const uploadAvatar = async (id: string, file: File): Promise<User> => {
  const form = new FormData();
  form.append('file', file);
  return (await api.post<User>(`/users/${id}/avatar`, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
};

/** 021 US18 (self-service): replaces the signed-in user's own photo. */
export const uploadMyAvatar = async (file: File): Promise<User> => {
  const form = new FormData();
  form.append('file', file);
  return (await api.post<User>('/users/me/avatar', form, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
};

export const remove = async (id: string): Promise<User> => (await api.delete<User>(`/users/${id}`)).data;

/** 035 (MVP v1.31 §6 rule 33): the person's own sign-in e-mail, with the current password — every clinic follows. */
export const changeSignInEmail = async (email: string, currentPassword: string): Promise<{ email: string }> =>
  (await api.put<{ email: string }>('/users/me/sign-in-email', { email, current_password: currentPassword })).data;

export const setRoles = async (id: string, role_ids: string[]): Promise<User> =>
  (await api.put<User>(`/users/${id}/roles`, { role_ids })).data;

/** MVP v1.6 §6 rule 9 — the signed-in user's own interface preferences (014 R4/R5). */
export const getMyPreferences = async (): Promise<Preferences> => (await api.get<Preferences>('/users/me/preferences')).data;

export const updateMyPreferences = async (patch: Preferences): Promise<Preferences> =>
  (await api.patch<Preferences>('/users/me/preferences', patch)).data;
