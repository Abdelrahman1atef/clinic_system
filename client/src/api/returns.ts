import api from './client';

/**
 * MVP v1.63.8 §12 rule 44: a service on an issued invoice is billed and locked. The way out is a return request - reception or the doctor
 * asks (Invoices Request return); a holder of Invoices Update approves, which issues a credit note and, for the whole line, cancels the
 * procedure in one step. Money as clinic-digit strings.
 */

export type ReturnKind = 'whole' | 'part';
export type ReturnStatus = 'requested' | 'approved' | 'declined' | 'withdrawn' | 'expired' | 'invalidated';
export const RETURN_STATUSES: readonly ReturnStatus[] = ['requested', 'approved', 'declined', 'withdrawn', 'expired', 'invalidated'];

interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface ReturnRequest {
  id: string;
  status: ReturnStatus;
  kind: ReturnKind;
  reason: string;
  /** Set on a request for a part; `null` on a whole-line request. */
  patient_amount: string | null;
  insurer_amount: string | null;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  /** The decline reason, or the approver's note. */
  decision_reason: string | null;
  invoice: { id: string; invoice_number: string | null; patient: PersonRef & { patient_number: string } };
  line: { id: string; description: string };
  procedure: { id: string; name: string; status: string; tooth_number: number | null; encounter_id: string };
  requested_by: PersonRef | null;
  decided_by: PersonRef | null;
  credit_note: { id: string; credit_number: string } | null;
  care_financial_request: {
    id: string;
    status: 'pending' | 'approved_pending_execution' | 'executed' | 'rejected' | 'withdrawn' | 'expired' | 'invalidated' | 'execution_failed';
    expires_at: string;
    payload: { disposition?: { kind: 'retain' } };
  } | null;
}

/** The body of a request: the amounts only for `part` (the insurer's only when the line has an insurer share). */
export interface ReturnRequestInput {
  reason: string;
  kind: ReturnKind;
  patient_amount?: string;
  insurer_amount?: string;
}

/** What approving may state: nothing approves as asked; amounts approve a part of a whole-line request or less of a part request. */
export interface ApproveInput {
  patient_amount?: string;
  insurer_amount?: string;
  note?: string;
  disposition?: import('./billing').CreditDisposition;
}

export interface ApprovedReturn {
  request: ReturnRequest;
  credit_note: { id?: string; credit_number: string } & Record<string, unknown>;
}

export interface ReturnQuery {
  status?: ReturnStatus;
  procedure_id?: string;
  skip?: number;
  take?: number;
}

/** Invoices Request return: ask for a billed service to be taken back. */
export const request = async (procedureId: string, input: ReturnRequestInput): Promise<ReturnRequest> =>
  (await api.post<ReturnRequest>(`/procedures/${procedureId}/return-requests`, input)).data;

/** Invoices Update: the approver's queue (default status `requested`, with the oldest pending requests first). */
export const queue = async (params: ReturnQuery = {}): Promise<{ items: ReturnRequest[]; total: number }> =>
  (await api.get<{ items: ReturnRequest[]; total: number }>('/return-requests', { params: { ...params, with_total: true } })).data;

/** Invoices Request return: the caller's own requests. */
export const mine = async (params: ReturnQuery = {}): Promise<ReturnRequest[]> => (await api.get<ReturnRequest[]>('/return-requests/mine', { params })).data;

export const approve = async (id: string, input: ApproveInput = {}, key?: string): Promise<ApprovedReturn> =>
  (await api.post<ApprovedReturn>(`/return-requests/${id}/approve`, input, key ? { headers: { 'Idempotency-Key': key } } : undefined)).data;

export const decline = async (id: string, reason: string): Promise<ReturnRequest> => (await api.post<ReturnRequest>(`/return-requests/${id}/decline`, { reason })).data;

/** The requester or an Owner takes the request back. */
export const withdraw = async (id: string): Promise<ReturnRequest> => (await api.post<ReturnRequest>(`/return-requests/${id}/withdraw`, {})).data;
