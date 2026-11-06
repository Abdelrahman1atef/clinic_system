import api from './client';

export type ExchangeFormat = 'json' | 'csv' | 'fhir';
export type ExchangePart = 'chart' | 'perio';

export interface ExchangeExportParams {
  format: ExchangeFormat;
  parts?: ExchangePart[];
  anonymise?: boolean;
}

/**
 * 021 US14 (clinical_exchange, FR-088/FR-089): a single patient's chart/perio data, as JSON rows, a FHIR Bundle,
 * or a raw CSV file depending on `format`.
 */
export const exportPatientData = async (
  patientId: string,
  params: ExchangeExportParams
): Promise<unknown | Blob> => {
  const query = { format: params.format, anonymise: params.anonymise, parts: params.parts?.join(',') };
  if (params.format === 'csv') {
    const res = await api.get<Blob>(`/patients/${patientId}/clinical-export`, { params: query, responseType: 'blob' });
    return res.data;
  }
  const res = await api.get<unknown>(`/patients/${patientId}/clinical-export`, { params: query });
  return res.data;
};

/** FR-090: a QR code carrying only anonymised perio readings. */
export const exportPerioQr = async (perioExamId: string): Promise<{ payload: string }> => {
  const res = await api.get<{ payload: string }>(`/perio-exams/${perioExamId}/export`, { params: { format: 'qr' } });
  return res.data;
};

export interface CohortExportBody {
  kind: string;
  from: string;
  to: string;
  format: CohortFormat;
  /** Audit F-004: perio data sets only - one exam type; absent = every type. */
  exam_type?: string;
}

/** Audit 2026-10-19 (A6-02): a cohort export answers JSON rows or a CSV file — the API refuses `fhir` (contracts: csv|json). */
export type CohortFormat = Exclude<ExchangeFormat, 'fhir'>;

/** Always anonymised (FR-089) — Owner/Admin only (`clinical_data:export_cohort`). */
export const exportCohort = async (body: CohortExportBody): Promise<unknown | Blob> => {
  if (body.format === 'csv') {
    const res = await api.post<Blob>('/clinical-exports/cohort', body, { responseType: 'blob' });
    return res.data;
  }
  const res = await api.post<unknown>('/clinical-exports/cohort', body);
  return res.data;
};

export interface ImportPreviewItem {
  id: string;
  kind: string;
  summary: string;
  mappable: boolean;
  reason?: string;
  result_id?: string;
}

export interface ImportPreview {
  id: string;
  status: 'previewed' | 'applied' | 'discarded';
  items: ImportPreviewItem[];
  patient_mismatch: boolean;
}

/** FR-091: upload a FHIR bundle file for preview before anything is applied. */
export const importPreview = async (patientId: string, file: File): Promise<ImportPreview> => {
  const form = new FormData();
  form.append('file', file);
  const res = await api.post<ImportPreview>(`/patients/${patientId}/clinical-imports`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export interface ApplyImportBody {
  item_ids: string[];
  confirm_mismatch?: boolean;
}

export const applyImport = async (importId: string, body: ApplyImportBody): Promise<ImportPreview> => {
  const res = await api.post<ImportPreview>(`/clinical-imports/${importId}/apply`, body);
  return res.data;
};

export const discardImport = async (importId: string): Promise<ImportPreview> => {
  const res = await api.post<ImportPreview>(`/clinical-imports/${importId}/discard`);
  return res.data;
};
