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

/** The absolute address of a server path such as `/api/v1/…` (the API may live on another origin). */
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
