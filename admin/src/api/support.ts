import api from './client';

/** 028 (MVP v1.23 section 25 P45-P52): time-boxed support sessions. No patient data travels through any of these. */
export type SupportSessionMode = 'read_only' | 'full';
export type SupportSessionStatus = 'pending' | 'active' | 'declined' | 'expired' | 'ended';

export interface SupportSession {
  id: string;
  organization: { id: string; name: string; name_ar: string | null };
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

export interface SessionQuery {
  organization?: string;
  status?: SupportSessionStatus;
  admin?: string;
}

export interface StartInput {
  user_id: string;
  mode: SupportSessionMode;
  ticket_reference: string;
  reason: string;
  minutes: number;
}

const clean = (q: SessionQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as Record<string, string>;

export const list = async (query: SessionQuery = {}): Promise<SupportSession[]> =>
  (await api.get<{ items: SupportSession[] }>('/support-sessions', { params: clean(query) })).data.items;

/** Asks for a session; the API asks for a fresh authenticator code first. `pending` waits for a clinic Owner. */
export const start = async (tenantId: string, input: StartInput): Promise<SupportSession> =>
  (await api.post<SupportSession>(`/tenants/${tenantId}/support-sessions`, input)).data;

/** A 60-second, single-use link into the clinic app as the acted-as user (the code travels in the address fragment). */
export const open = async (id: string): Promise<{ url: string }> => (await api.post<{ url: string }>(`/support-sessions/${id}/open`)).data;

export const end = async (id: string): Promise<SupportSession> => (await api.post<SupportSession>(`/support-sessions/${id}/end`)).data;
