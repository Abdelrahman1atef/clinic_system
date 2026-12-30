import api from './client';
import { fileNameFrom } from './segments';

export type AuditAction = 'create' | 'read' | 'update' | 'delete' | 'login' | 'logout' | 'export' | 'print';

export interface AuditChange {
  before: unknown;
  after: unknown;
}

export interface AuditEntry {
  id: string;
  organization_id: string;
  branch_id: string | null;
  /** Null when only a platform administrator acted (027 support actions). */
  user_id: string | null;
  action: AuditAction;
  entity_type: string;
  entity_id: string;
  description: string;
  changes: Record<string, AuditChange> | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  user: { id: string; first_name: string; last_name: string; email: string | null; username?: string | null } | null;
  /**
   * 064 (owner 2026-12-30): the staff code the actor carried *in the branch of the operation*, frozen when the entry was
   * written. `null` for an entry whose actor has no code in that branch.
   */
  actor_staff_code?: string | null;
  /** 027 (MVP v1.22 §17 rule 8): the platform administrator acting as support, when there is one. */
  impersonator?: { id: string; name: string } | null;
  /** 028 (P50): the support session this entry was made in, when there is one. */
  support_session_id?: string | null;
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
  /** 028 (P50): only the entries made during one support session. */
  support_session?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

const clean = (q: AuditQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));

export const list = async (q: AuditQuery = {}): Promise<AuditPage> => (await api.get<AuditPage>('/audit-logs', { params: clean(q) })).data;

/** 062 FR-031: the entries the list shows for the same filters, as a CSV file (at most 10,000 entries; the server refuses more). */
export const downloadCsv = async (q: AuditQuery = {}): Promise<{ blob: Blob; fileName: string }> => {
  const { skip: _skip, take: _take, ...filters } = q;
  const res = await api.get<Blob>('/audit-logs', { params: { ...clean(filters), format: 'csv' }, responseType: 'blob' });
  const disposition = (res.headers as Record<string, string | undefined> | undefined)?.['content-disposition'];
  return { blob: res.data, fileName: fileNameFrom(disposition, 'audit-log.csv') };
};

export const forEntity = async (type: string, id: string, q: AuditQuery = {}): Promise<AuditPage> =>
  (await api.get<AuditPage>(`/audit-logs/entity/${type}/${id}`, { params: clean(q) })).data;

export const forUser = async (id: string, q: AuditQuery = {}): Promise<AuditPage> =>
  (await api.get<AuditPage>(`/audit-logs/user/${id}`, { params: clean(q) })).data;
