import api from './client';

export type AuditAction = 'create' | 'read' | 'update' | 'delete' | 'login' | 'logout' | 'export' | 'print';

export interface AuditChange {
  before: unknown;
  after: unknown;
}

export interface AuditEntry {
  id: string;
  organization_id: string;
  branch_id: string | null;
  user_id: string;
  action: AuditAction;
  entity_type: string;
  entity_id: string;
  description: string;
  changes: Record<string, AuditChange> | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  user: { id: string; first_name: string; last_name: string; email: string };
}

export interface AuditPage {
  items: AuditEntry[];
  total: number;
  skip: number;
  take: number;
  meta?: { entity_types: string[]; actions: AuditAction[] };
}

export interface AuditQuery {
  entity_type?: string;
  action?: AuditAction | '';
  user_id?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

const clean = (q: AuditQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));

export const list = async (q: AuditQuery = {}): Promise<AuditPage> => (await api.get<AuditPage>('/audit-logs', { params: clean(q) })).data;

export const forEntity = async (type: string, id: string, q: AuditQuery = {}): Promise<AuditPage> =>
  (await api.get<AuditPage>(`/audit-logs/entity/${type}/${id}`, { params: clean(q) })).data;

export const forUser = async (id: string, q: AuditQuery = {}): Promise<AuditPage> =>
  (await api.get<AuditPage>(`/audit-logs/user/${id}`, { params: clean(q) })).data;
