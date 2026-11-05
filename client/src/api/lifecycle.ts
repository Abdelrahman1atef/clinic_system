import api, { API_BASE_URL } from './client';

/**
 * 034 (MVP v1.30 §25 L1–L8, contracts/api.md): the clinic's data — whole-clinic exports (Tenant Data *Export*, Owner) and
 * the deletion confirmation (Tenant Data *Delete confirm*, Owner).
 */
export type ExportStatus = 'queued' | 'preparing' | 'ready' | 'failed' | 'expired';

export interface TenantExport {
  id: string;
  status: ExportStatus;
  progress: number;
  size_bytes: number | null;
  counts: { tables?: Record<string, number>; files?: number; file_bytes?: number; missing_files?: string[] };
  requested_by: 'owner' | 'platform';
  created_at: string;
  ready_at: string | null;
  expires_at: string | null;
  removed_at: string | null;
  download_count: number;
  last_downloaded_at: string | null;
  error: string | null;
}

export const listExports = async (): Promise<TenantExport[]> => (await api.get<TenantExport[]>('/tenant-exports')).data;

export const requestExport = async (): Promise<TenantExport> => (await api.post<TenantExport>('/tenant-exports')).data;

/** A single-use download URL (5 minutes) for a ready export. */
export const downloadLink = async (id: string): Promise<{ url: string; expires_in: number }> =>
  (await api.post<{ url: string; expires_in: number }>(`/tenant-exports/${id}/download-link`)).data;

/** The absolute address of a server path such as a download link's (the API may live on another origin). */
export const absoluteApiUrl = (path: string): string => {
  try {
    return new URL(path, new URL(API_BASE_URL, window.location.origin).origin).toString();
  } catch {
    return path;
  }
};

// ---- deletion (US3) ------------------------------------------------------------------------------------------------------

export type DeletionStatus = 'scheduled' | 'confirmed' | 'running' | 'completed' | 'cancelled';

export interface DeletionInfo {
  deletion: {
    id: string;
    status: DeletionStatus;
    scheduled_for: string;
    retention_ends_at: string;
    owner_confirmed_at: string | null;
    owner_copy: 'export_downloaded' | 'kept_elsewhere' | null;
  } | null;
  slug: string;
  export_downloaded: boolean;
}

export const getDeletion = async (): Promise<DeletionInfo> => (await api.get<DeletionInfo>('/tenant-deletion')).data;

export const confirmDeletion = async (body: { slug: string; copy: 'export_downloaded' | 'kept_elsewhere' }): Promise<DeletionInfo> =>
  (await api.post<DeletionInfo>('/tenant-deletion/confirm', body)).data;

export const withdrawDeletion = async (): Promise<DeletionInfo> => (await api.post<DeletionInfo>('/tenant-deletion/withdraw')).data;

// ---- data-subject requests (US4, §25 L11) --------------------------------------------------------------------------------

export type DataRequestType = 'access' | 'correction' | 'erasure' | 'objection';
export type DataRequestChannel = 'in_person' | 'phone' | 'email' | 'whatsapp' | 'letter' | 'other';
export type DataRequestStatus = 'received' | 'in_progress' | 'completed' | 'refused';

export const DATA_REQUEST_TYPES: DataRequestType[] = ['access', 'correction', 'erasure', 'objection'];
export const DATA_REQUEST_CHANNELS: DataRequestChannel[] = ['in_person', 'phone', 'email', 'whatsapp', 'letter', 'other'];
export const DATA_REQUEST_STATUSES: DataRequestStatus[] = ['received', 'in_progress', 'completed', 'refused'];

export interface DataRequestEvent {
  action: 'created' | 'status_changed' | 'extended' | 'note';
  from_status: DataRequestStatus | null;
  to_status: DataRequestStatus | null;
  reason: string | null;
  user_id: string;
  created_at: string;
}

export interface DataRequest {
  id: string;
  patient_id: string | null;
  patient_name: string | null;
  /** The patient's Arabic name, when recorded (shown on the Arabic page). */
  patient_name_ar: string | null;
  patient_file_number: string | null;
  requester_name: string | null;
  type: DataRequestType;
  channel: DataRequestChannel;
  received_at: string;
  due_at: string;
  extended_at: string | null;
  extension_reason: string | null;
  status: DataRequestStatus;
  decision_reason: string | null;
  notes: string | null;
  decided_at: string | null;
  created_at: string;
  overdue: boolean;
  days_left: number | null;
  can_extend: boolean;
  retention_note: boolean;
  events?: DataRequestEvent[];
}

export interface DataRequestFilters {
  status?: DataRequestStatus;
  type?: DataRequestType;
  overdue?: boolean;
}

export const listDataRequests = async (filters: DataRequestFilters = {}): Promise<DataRequest[]> =>
  (await api.get<DataRequest[]>('/data-requests', { params: { ...filters, overdue: filters.overdue ? 'true' : undefined } })).data;

export const getDataRequest = async (id: string): Promise<DataRequest> => (await api.get<DataRequest>(`/data-requests/${id}`)).data;

export interface NewDataRequest {
  patient_id?: string | null;
  requester_name?: string | null;
  type: DataRequestType;
  channel: DataRequestChannel;
  received_at: string;
  notes?: string | null;
}

export const createDataRequest = async (body: NewDataRequest): Promise<DataRequest> => (await api.post<DataRequest>('/data-requests', body)).data;

export const updateDataRequest = async (id: string, body: { status?: DataRequestStatus; decision_reason?: string | null; notes?: string | null }): Promise<DataRequest> =>
  (await api.patch<DataRequest>(`/data-requests/${id}`, body)).data;

/** Audit CLN-11: the whole record of the patient an access request names, as the `.tar.gz` the server builds. */
export const downloadPatientRecord = async (id: string): Promise<Blob> => (await api.get<Blob>(`/data-requests/${id}/record`, { responseType: 'blob' })).data;

export const extendDataRequest = async (id: string, reason: string): Promise<DataRequest> => (await api.post<DataRequest>(`/data-requests/${id}/extend`, { reason })).data;

// ---- address and domains (US5–US6, §25 L12–L17) ------------------------------------------------------------------------------

export interface AddressInfo {
  slug: string;
  host: string | null;
  former: { slug: string; replaced_at: string }[];
  can_change_at: string | null;
  subdomains_enabled: boolean;
  base_domain: string | null;
}

export const getAddress = async (): Promise<AddressInfo> => (await api.get<AddressInfo>('/organization/address')).data;

export const changeAddress = async (slug: string): Promise<AddressInfo> => (await api.put<AddressInfo>('/organization/address', { slug })).data;

export type DomainStatus = 'pending' | 'active' | 'disabled';

export interface CustomDomain {
  id: string;
  host: string;
  status: DomainStatus;
  verified_at: string | null;
  last_checked_at: string | null;
  check_failures: number;
  disabled_reason: 'operator' | 'verification_lost' | 'removed' | null;
  created_at: string;
  records: { type: 'TXT' | 'CNAME'; name: string; value: string }[];
}

export const listDomains = async (): Promise<CustomDomain[]> => (await api.get<CustomDomain[]>('/domains')).data;

export const addDomain = async (host: string): Promise<CustomDomain> => (await api.post<CustomDomain>('/domains', { host })).data;

export const verifyDomain = async (id: string): Promise<CustomDomain> => (await api.post<CustomDomain>(`/domains/${id}/verify`)).data;

export const removeDomain = async (id: string): Promise<CustomDomain> => (await api.delete<CustomDomain>(`/domains/${id}`)).data;
