import api from './client';

/** 027 US9: staff found by the support search — metadata only. */
export interface StaffHit {
  id: string;
  name: string;
  email: string;
  status: string;
  roles: string[];
  last_login_at: string | null;
  locked: boolean;
  organization: { id: string; name: string; name_ar: string | null; status: string };
}

export type SupportAction = 'reset-link' | 'unlock' | 'revoke-sessions';

/** 035 (MVP v1.31 §6 rule 28): one person and the clinics they belong to (the second factor is the person's). */
export interface StaffPerson {
  identity: { id: string; email: string; factor: boolean; locked: boolean };
  memberships: StaffHit[];
}

export const searchStaff = async (q: string): Promise<StaffHit[]> => (await api.get<{ items: StaffHit[] }>('/staff', { params: { q } })).data.items;

/** The same search, with the memberships grouped by person (035). */
export const searchStaffPeople = async (q: string): Promise<{ items: StaffHit[]; people: StaffPerson[] }> => {
  const data = (await api.get<{ items: StaffHit[]; people?: StaffPerson[] }>('/staff', { params: { q } })).data;
  return { items: data.items, people: data.people ?? [] };
};

/** 035 (§6 rule 31): clears a person's second factor shared by several clinics — a reason and a fresh code. */
export const resetIdentityFactor = async (identityId: string, reason: string): Promise<void> => {
  await api.post(`/identities/${identityId}/factor/reset`, { reason });
};

export const supportAction = async (userId: string, action: SupportAction, reason: string): Promise<StaffHit> =>
  (await api.post<{ user: StaffHit }>(`/staff/${userId}/${action}`, { reason })).data.user;

/** 027 US10: readiness parts, queue depths, webhook notes and failed messages per clinic. */
export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export interface HealthData {
  checked_at: string;
  parts: { database: boolean; redis: boolean; storage: boolean };
  queues: Record<string, QueueCounts>;
  webhook_errors: Array<{ at: string; reason: string; phone_number_id: string | null }>;
  failed_messages: Array<{ organization_id: string; name: string; failed: number }>;
  errors_last_hour: number;
}

export const health = async (): Promise<HealthData> => (await api.get<HealthData>('/health')).data;

export const retryFailed = async (queue: string): Promise<{ queue: string; retried: number }> =>
  (await api.post<{ queue: string; retried: number }>(`/queues/${queue}/retry-failed`, {})).data;

/** 029 (FR-027): the owner-only, step-up-gated production log drill — writes one tagged test error and returns its reference. */
export const logDrill = async (): Promise<{ reference: string }> => (await api.post<{ reference: string }>('/health/log-drill', {})).data;
