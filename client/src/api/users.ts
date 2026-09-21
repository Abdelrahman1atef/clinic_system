import api from './client';

export interface User {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  is_provider: boolean;
  specialty?: string | null;
  status: 'active' | 'inactive' | 'suspended';
  created_at: string;
}

export interface CreateUserInput {
  organization_id: string;
  branch_id: string;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  is_provider?: boolean;
}

export const list = async (): Promise<User[]> => (await api.get<User[]>('/users')).data;

export const get = async (id: string): Promise<User> => (await api.get<User>(`/users/${id}`)).data;

export const create = async (input: CreateUserInput): Promise<User> => (await api.post<User>('/users', input)).data;

export const update = async (id: string, input: Partial<CreateUserInput>): Promise<User> =>
  (await api.put<User>(`/users/${id}`, input)).data;

export const remove = async (id: string): Promise<User> => (await api.delete<User>(`/users/${id}`)).data;
