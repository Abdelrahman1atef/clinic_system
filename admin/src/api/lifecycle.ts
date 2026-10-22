import api from './client';

/**
 * 034 (MVP v1.30 §25 part 4, contracts/api.md *Platform API*): a clinic's data lifecycle from the console — the *Data*
 * tab, a whole-clinic export for its Owners, scheduling and cancelling a deletion, disabling a custom domain — and the
 * restore drills. Writes need a fresh code (step-up), asked for by the client when the API wants one.
 */
export type ExportStatus = 'queued' | 'preparing' | 'ready' | 'failed' | 'expired';
export type DeletionStatus = 'scheduled' | 'confirmed' | 'running' | 'completed' | 'cancelled';
export type DomainStatus = 'pending' | 'active' | 'disabled';

export interface TenantExportRow {
  id: string;
  status: ExportStatus;
  progress: number;
  size_bytes: number | null;
  requested_by: 'owner' | 'platform';
  created_at: string;
  ready_at: string | null;
  expires_at: string | null;
  removed_at: string | null;
  download_count: number;
  last_downloaded_at: string | null;
  error: string | null;
}

export interface Deletion {
  id: string;
  status: DeletionStatus;
  scheduled_for: string;
  retention_ends_at: string;
  scheduled_reason: string;
  owner_confirmed_at: string | null;
  owner_copy: 'export_downloaded' | 'kept_elsewhere' | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
  step: string | null;
  result_counts: Record<string, number> | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface TenantDomainRow {
  id: string;
  host: string;
  status: DomainStatus;
  verified_at: string | null;
  last_checked_at: string | null;
  check_failures: number;
  disabled_reason: 'operator' | 'verification_lost' | 'removed' | null;
  created_at: string;
}

export interface TenantData {
  slug: string;
  status: string;
  deleted_at: string | null;
  retention_ends_at: string | null;
  can_schedule_deletion: boolean;
  deletion: Deletion | null;
  deletion_history: Deletion[];
  exports: TenantExportRow[];
  domains: TenantDomainRow[];
  data_requests: { open: number; overdue: number };
}

export const tenantData = async (id: string): Promise<TenantData> => (await api.get<TenantData>(`/tenants/${id}/data`)).data;

export const requestExport = async (id: string, reason: string): Promise<TenantExportRow> =>
  (await api.post<TenantExportRow>(`/tenants/${id}/exports`, { reason })).data;

export const scheduleDeletion = async (id: string, body: { scheduled_for: string; reason: string }): Promise<Deletion> =>
  (await api.post<Deletion>(`/tenants/${id}/deletion`, body)).data;

export const cancelDeletion = async (id: string, reason: string): Promise<Deletion> => (await api.delete<Deletion>(`/tenants/${id}/deletion`, { data: { reason } })).data;

export const disableDomain = async (id: string, domainId: string, reason: string): Promise<TenantDomainRow> =>
  (await api.post<TenantDomainRow>(`/tenants/${id}/domains/${domainId}/disable`, { reason })).data;

// ---- restore drills (§25 L19) ---------------------------------------------------------------------------------------------

export interface RestoreDrill {
  id: string;
  performed_on: string;
  duration_minutes: number;
  result: 'passed' | 'failed';
  notes: string | null;
  recorded_by_admin_id: string;
  created_at: string;
}

export interface RestoreDrills {
  drills: RestoreDrill[];
  last_passed_on: string | null;
  overdue: boolean;
  warning_days: number;
}

export const restoreDrills = async (): Promise<RestoreDrills> => (await api.get<RestoreDrills>('/restore-drills')).data;

export const recordDrill = async (body: { performed_on: string; duration_minutes: number; result: 'passed' | 'failed'; notes?: string | null }): Promise<RestoreDrill> =>
  (await api.post<RestoreDrill>('/restore-drills', body)).data;
