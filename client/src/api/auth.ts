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
}

export interface LoginResult {
  token: string;
  user: AuthUser;
}

export const login = async (email: string, password: string): Promise<LoginResult> =>
  (await api.post<LoginResult>('/auth/login', { email, password })).data;

export const logout = async (): Promise<void> => {
  await api.post('/auth/logout');
};
