import api from './client';
import type { Preferences } from '../preferences/store';

export interface UserRole {
  id: string;
  name: string;
  slug: string;
}

export interface User {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  is_provider: boolean;
  specialty?: string | null;
  status: 'active' | 'inactive' | 'suspended';
  created_at: string;
  roles: UserRole[];
}

export interface CreateUserInput {
  branch_id: string;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  is_provider?: boolean;
  /** Spec §6 rule 3: at least one role. */
  role_ids: string[];
}

export const list = async (): Promise<User[]> => (await api.get<User[]>('/users')).data;

export const get = async (id: string): Promise<User> => (await api.get<User>(`/users/${id}`)).data;

export const create = async (input: CreateUserInput): Promise<User> => (await api.post<User>('/users', input)).data;

export const update = async (id: string, input: Partial<Omit<CreateUserInput, 'role_ids'>>): Promise<User> =>
  (await api.put<User>(`/users/${id}`, input)).data;

export const remove = async (id: string): Promise<User> => (await api.delete<User>(`/users/${id}`)).data;

export const setRoles = async (id: string, role_ids: string[]): Promise<User> =>
  (await api.put<User>(`/users/${id}/roles`, { role_ids })).data;

/** MVP v1.6 §6 rule 9 — the signed-in user's own interface preferences (014 R4/R5). */
export const getMyPreferences = async (): Promise<Preferences> => (await api.get<Preferences>('/users/me/preferences')).data;

export const updateMyPreferences = async (patch: Preferences): Promise<Preferences> =>
  (await api.patch<Preferences>('/users/me/preferences', patch)).data;
