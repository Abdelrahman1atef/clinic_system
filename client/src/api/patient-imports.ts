import api from './client';

/**
 * 026 US5 (contracts/endpoints.md *Patient imports*): preview, apply, discard and undo a spreadsheet import —
 * Patients Import (Owner, Admin).
 */

export type PatientImportStatus = 'previewed' | 'applying' | 'applied' | 'discarded' | 'undone' | 'failed';

export interface PersonRef {
  id: string;
  name: string;
}

export interface BranchRef {
  id: string;
  name: string;
  name_ar: string | null;
}

/** contracts/endpoints.md `PatientImportSummary`. */
export interface PatientImportSummary {
  id: string;
  branch: BranchRef;
  file_name: string;
  status: PatientImportStatus;
  /** Why a run ended `failed` - `job_failed`, `queue_unavailable` or `stalled`; null on every other status. */
  failure_reason: string | null;
  total_rows: number;
  ready_count: number;
  incomplete_count: number;
  duplicate_count: number;
  refused_count: number;
  created_count: number;
  skipped_count: number;
  removed_count: number;
  kept_count: number;
  ignored_columns: string[];
  created_by: PersonRef;
  applied_by: PersonRef | null;
  undone_by: PersonRef | null;
  applied_at: string | null;
  undone_at: string | null;
  expires_at: string | null;
  created_at: string;
  can_apply: boolean;
  can_discard: boolean;
  can_undo: boolean;
}

/** contracts/endpoints.md `ImportColumn` — the template's source of truth. */
export interface ImportColumn {
  key: string;
  heading_en: string;
  heading_ar: string;
  required: boolean;
  example: string;
  format?: 'date' | 'list' | 'phone' | 'enum';
  values?: string[];
}

export interface Page<T> {
  items: T[];
  total: number;
}

export const list = async (params: { skip?: number; take?: number } = {}): Promise<Page<PatientImportSummary> & { columns: ImportColumn[] }> =>
  (await api.get<Page<PatientImportSummary> & { columns: ImportColumn[] }>('/patient-imports', { params })).data;

export const get = async (id: string): Promise<PatientImportSummary> => (await api.get<PatientImportSummary>(`/patient-imports/${id}`)).data;

export interface PreviewInput {
  branch_id: string;
  file_name: string;
  header: string[];
  rows: string[][];
}

export const preview = async (input: PreviewInput): Promise<PatientImportSummary> => (await api.post<PatientImportSummary>('/patient-imports', input)).data;

export type RowGroup = 'ready' | 'duplicate' | 'refused';

export interface ImportRowMatch {
  kind: 'existing' | 'row';
  patient_id?: string;
  patient_number?: string;
  name?: string;
  row?: number;
  by: 'phone_name' | 'national_id' | 'name_dob';
}

export interface ImportRow {
  n: number;
  incomplete: boolean;
  values: Record<string, string>;
  reasons?: { key: string; params?: Record<string, unknown> }[];
  match?: ImportRowMatch;
}

export const rows = async (id: string, group: RowGroup, params: { skip?: number; take?: number } = {}): Promise<Page<ImportRow>> =>
  (await api.get<Page<ImportRow>>(`/patient-imports/${id}/rows`, { params: { ...params, group } })).data;

/** The refused rows as a CSV file (a reason column, in the caller's language). */
export const refusedRowsCsv = async (id: string): Promise<Blob> =>
  (await api.get<Blob>(`/patient-imports/${id}/rows`, { params: { group: 'refused', format: 'csv' }, responseType: 'blob' })).data;

export const apply = async (id: string, include_rows: number[] = []): Promise<PatientImportSummary> =>
  (await api.post<PatientImportSummary>(`/patient-imports/${id}/apply`, { include_rows })).data;

export const discard = async (id: string): Promise<PatientImportSummary> => (await api.post<PatientImportSummary>(`/patient-imports/${id}/discard`)).data;

export interface KeptPatient {
  patient_id: string;
  patient_number: string;
  name: string;
  reasons: string[];
}

export const undo = async (id: string): Promise<{ import: PatientImportSummary; kept: KeptPatient[] }> =>
  (await api.post<{ import: PatientImportSummary; kept: KeptPatient[] }>(`/patient-imports/${id}/undo`)).data;
