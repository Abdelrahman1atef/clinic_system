import api from './client';

/** 028 (MVP v1.23 section 25 P46): what the clinic lets platform support do. */
export type SupportAccessSetting = 'allowed_with_notice' | 'approval_required' | 'off';
export const SUPPORT_ACCESS_SETTINGS: readonly SupportAccessSetting[] = ['allowed_with_notice', 'approval_required', 'off'];

export type SupportSessionStatus = 'pending' | 'active' | 'declined' | 'expired' | 'ended';
export type SupportSessionMode = 'read_only' | 'full';

export interface SupportSessionRow {
  id: string;
  operator: { id: string; name: string };
  target_user: { id: string; name: string };
  mode: SupportSessionMode;
  ticket_reference: string;
  reason: string;
  minutes: number;
  status: SupportSessionStatus;
  requested_at: string;
  started_at: string | null;
  expires_at: string | null;
  ended_at: string | null;
  ended_by: string | null;
}

export interface SupportAccessPage {
  setting: SupportAccessSetting;
  sessions: SupportSessionRow[];
}

export const get = async (): Promise<SupportAccessPage> => (await api.get<SupportAccessPage>('/support-access')).data;

export const setSetting = async (setting: SupportAccessSetting): Promise<{ setting: SupportAccessSetting }> =>
  (await api.put<{ setting: SupportAccessSetting }>('/support-access', { setting })).data;

export const approve = async (id: string): Promise<SupportSessionRow> => (await api.post<SupportSessionRow>(`/support-access/sessions/${id}/approve`)).data;
export const decline = async (id: string): Promise<SupportSessionRow> => (await api.post<SupportSessionRow>(`/support-access/sessions/${id}/decline`)).data;
export const end = async (id: string): Promise<SupportSessionRow> => (await api.post<SupportSessionRow>(`/support-access/sessions/${id}/end`)).data;
