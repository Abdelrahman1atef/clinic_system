import api from './client';

export type PermissionScope = 'all' | 'own' | 'summary' | 'financial';

export interface Grant {
  resource: string;
  action: string;
  scope: PermissionScope;
}

export interface Role {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string | null;
  is_system: boolean;
  permissions: Grant[];
  user_count: number;
  created_at: string;
  updated_at: string;
}

export interface CreateRoleInput {
  name: string;
  slug: string;
  description?: string;
  /** 015: start from another role's grants. */
  copy_from_role_id?: string;
}

export const list = async (): Promise<Role[]> => (await api.get<Role[]>('/roles')).data;

export const get = async (id: string): Promise<Role> => (await api.get<Role>(`/roles/${id}`)).data;

export const create = async (input: CreateRoleInput): Promise<Role> => (await api.post<Role>('/roles', input)).data;

export const remove = async (id: string): Promise<Role> => (await api.delete<Role>(`/roles/${id}`)).data;

export const setPermissions = async (id: string, permissions: Grant[]): Promise<Role> =>
  (await api.put<Role>(`/roles/${id}/permissions`, { permissions })).data;
