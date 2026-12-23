import api from './client';

export interface TakeoverContext {
  episode_id: string;
  encounter_id: string;
  branch_id: string;
  revision: number;
  responsible_provider_id: string;
  appointment_status: string | null;
  encounter_status: string | null;
  can_take_over: boolean;
}

export const policyStatus = async () => (await api.get<{ strict: boolean }>('/care-episodes/policy')).data;

export interface TakeoverCandidate {
  encounter_id: string;
  encounter_number: string;
  provider: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
}

export const takeoverCandidates = async () =>
  (await api.get<TakeoverCandidate[]>('/care-episodes/takeover-candidates', { cache: false })).data;

export interface AssignmentPerson {
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  employee_number?: string | null;
}

export interface AssignmentContext {
  episode_id: string;
  parent_type: 'appointment' | 'encounter';
  parent_id: string;
  branch_id: string;
  revision: number;
  status: 'active' | 'assignment_required' | 'closed';
  encounter_status: string | null;
  appointment_status: string | null;
  responsible_provider: AssignmentPerson;
  responsible_receptionist: AssignmentPerson | null;
  pending_offers: Array<{
    id: string; kind: 'provider' | 'receptionist'; status: string; initiated_by_id: string; from_user_id: string | null;
    target_user_id: string; reason: string; reason_category: string; expected_revision: number; expires_at: string;
  }>;
  assignment_history: Array<{
    id: string; mode: string; responsibility_revision: number; reason_category: string | null; reason: string | null;
    evidence_reference: string | null; created_at: string; actor: AssignmentPerson | null;
    provider_before: AssignmentPerson | null; provider_after: AssignmentPerson | null;
    receptionist_before: AssignmentPerson | null; receptionist_after: AssignmentPerson | null;
  }>;
  capabilities: { offer_provider: boolean; handover_desk: boolean; resolve_assignment: boolean; reassign_provider: boolean };
}

export interface TransferOffer {
  id: string;
  kind: 'provider' | 'receptionist';
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'expired' | 'invalidated';
  reason: string;
  reason_category: string;
  expected_revision: number;
  expires_at: string;
  created_at: string;
  initiated_by_id: string;
  target_user_id: string;
  is_target: boolean;
  from_user: AssignmentPerson | null;
  target_user: AssignmentPerson;
  initiator: AssignmentPerson;
  episode: { id: string; revision: number; status: string; encounter: { id: string; encounter_number: string; status: string } | null;
    appointment: { id: string; start_time: string; status: string } | null };
}

export const takeoverContext = async (encounterId: string) =>
  (await api.get<TakeoverContext>(`/care-episodes/encounters/${encounterId}/takeover-context`)).data;

export const emergencyTakeover = async (
  encounterId: string,
  input: { expected_revision: number; idempotency_key: string; reason: string; confirm: true },
) => (await api.post<{ episode_id: string; encounter_id: string; responsible_provider_id: string; revision: number }>(
  `/care-episodes/encounters/${encounterId}/takeover`, input,
)).data;

export const assignmentContext = async (parentType: 'appointment' | 'encounter', parentId: string) =>
  (await api.get<AssignmentContext>(`/care-episodes/${parentType}s/${parentId}/assignment-context`)).data;

export const assignmentTargets = async (parentType: 'appointment' | 'encounter', parentId: string, kind: 'provider' | 'receptionist') =>
  (await api.get<AssignmentPerson[]>('/care-episodes/assignment-targets', { params: { parent_type: parentType, parent_id: parentId, kind } })).data;

export const createAssignmentOffer = async (parentType: 'appointment' | 'encounter', parentId: string, action: 'provider-transfers' | 'desk-handovers' | 'resolve-assignment', input: {
  expected_revision: number; target_user_id: string; idempotency_key: string; reason_category: string; reason: string; evidence_reference?: string;
}) => (await api.post<{ id: string; status: string; expires_in_hours?: number }>(
  `/care-episodes/${parentType}s/${parentId}/${action}`,
  input,
)).data;

/** The manager path: immediate, so it returns the new responsibility revision rather than an offer id. */
export const reassignProvider = async (parentType: 'appointment' | 'encounter', parentId: string, input: {
  expected_revision: number; target_user_id: string; idempotency_key: string; reason_category: string; reason: string;
}) => (await api.post<{ episode_id: string; responsible_provider_id: string; revision: number }>(
  `/care-episodes/${parentType}s/${parentId}/provider-reassignments`,
  input,
)).data;

export const myTransferOffers = async () => (await api.get<TransferOffer[]>('/care-episodes/transfers/mine')).data;
export const respondToTransferOffer = async (id: string, action: 'accept' | 'reject' | 'withdraw') =>
  (await api.post<{ id: string; status: string; episode_id?: string; revision?: number }>(`/care-episodes/transfers/${id}/${action}`, {})).data;
