import api from './client';
import type { PlatformAdmin, PlatformRole } from './auth';

export interface AdminRow extends PlatformAdmin {
  last_login_at: string | null;
  factor_enrolled_at: string | null;
}

export const list = async (): Promise<AdminRow[]> => (await api.get<{ items: AdminRow[] }>('/admins')).data.items;

export const invite = async (input: { name: string; email: string; role: PlatformRole }): Promise<AdminRow> => (await api.post<AdminRow>('/admins', input)).data;

export const update = async (id: string, input: { role?: PlatformRole; status?: 'active' | 'deactivated' }): Promise<AdminRow> =>
  (await api.patch<AdminRow>(`/admins/${id}`, input)).data;

export const resetFactor = async (id: string): Promise<AdminRow> => (await api.post<AdminRow>(`/admins/${id}/reset-factor`)).data;
