import api from './client';

export interface Provider {
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  email: string;
  specialty: string | null;
  branch_id: string;
}

export interface ScheduleEntry {
  id?: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  slot_duration: number;
  is_available?: boolean;
}

export const list = async (branch_id?: string): Promise<Provider[]> => (await api.get<Provider[]>('/providers', { params: branch_id ? { branch_id } : {} })).data;

export const getSchedule = async (providerId: string, branch_id?: string): Promise<ScheduleEntry[]> =>
  (await api.get<ScheduleEntry[]>(`/providers/${providerId}/schedule`, { params: branch_id ? { branch_id } : {} })).data;

export const setSchedule = async (providerId: string, entries: Omit<ScheduleEntry, 'id'>[], branch_id?: string): Promise<ScheduleEntry[]> =>
  (await api.put<ScheduleEntry[]>(`/providers/${providerId}/schedule`, { entries, branch_id })).data;

/** Display name honouring the Arabic name when the UI runs in Arabic. */
export const providerName = (p: { first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null }, lng: string) =>
  lng === 'ar' && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`.trim();
