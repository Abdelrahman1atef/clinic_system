import api from './client';

export type AuditOutcome = 'success' | 'refused' | 'failed';

export interface AuditEntry {
  id: string;
  created_at: string;
  admin: { id: string; name: string } | null;
  role: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  organization: { id: string; name: string; slug: string } | null;
  reason: string | null;
  outcome: AuditOutcome;
  changes: Record<string, unknown> | null;
  ip_address: string | null;
}

export interface AuditPage {
  items: AuditEntry[];
  total: number;
  page: number;
  page_size: number;
}

export interface AuditQuery {
  admin?: string;
  organization?: string;
  action?: string;
  outcome?: AuditOutcome | '';
  from?: string;
  to?: string;
  page?: number;
}

const clean = (q: AuditQuery): Record<string, string | number> =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string | number>;

export const list = async (query: AuditQuery): Promise<AuditPage> => (await api.get<AuditPage>('/audit-logs', { params: clean(query) })).data;

/** The CSV file for the same filters (owners; the step-up dialog opens first). */
export const exportCsv = async (query: AuditQuery): Promise<Blob> =>
  (await api.get<Blob>('/audit-logs', { params: { ...clean(query), format: 'csv' }, responseType: 'blob' })).data;
