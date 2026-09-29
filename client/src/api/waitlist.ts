import api from './client';

export type WaitlistStatus = 'waiting' | 'contacted' | 'booked' | 'expired';
export type WaitlistPreferredTime = 'morning' | 'afternoon' | 'evening' | 'any';

export const WAITLIST_STATUSES: WaitlistStatus[] = ['waiting', 'contacted', 'booked', 'expired'];
export const WAITLIST_PREFERRED_TIMES: WaitlistPreferredTime[] = ['morning', 'afternoon', 'evening', 'any'];

export interface WaitlistEntry {
  id: string;
  branch_id: string;
  patient_id: string;
  provider_id: string | null;
  preferred_date: string | null;
  preferred_time: WaitlistPreferredTime;
  service_id: string | null;
  notes: string | null;
  status: WaitlistStatus;
  priority: number;
  created_at: string;
  patient: { id: string; patient_number: string; first_name: string; last_name: string; phone: string };
  provider: { id: string; first_name: string; last_name: string } | null;
  service: { id: string; name: string } | null;
  /** 015 R10: the appointment a booked entry became. */
  appointment?: { id: string; appointment_number: string; date: string; start_time: string } | null;
}

export interface WaitlistInput {
  patient_id: string;
  provider_id?: string;
  preferred_date?: string;
  preferred_time?: WaitlistPreferredTime;
  notes?: string;
  priority?: number;
}

export const list = async (status?: WaitlistStatus): Promise<WaitlistEntry[]> =>
  (await api.get<WaitlistEntry[]>('/waitlist', { params: status ? { status } : {} })).data;
export const add = async (input: WaitlistInput): Promise<WaitlistEntry> => (await api.post<WaitlistEntry>('/waitlist', input)).data;
export const update = async (id: string, input: Partial<WaitlistInput> & { status?: WaitlistStatus }): Promise<WaitlistEntry> =>
  (await api.put<WaitlistEntry>(`/waitlist/${id}`, input)).data;
export const remove = async (id: string): Promise<WaitlistEntry> => (await api.delete<WaitlistEntry>(`/waitlist/${id}`)).data;
