import api from './client';

/** MVP §10 rule P23 (v1.16, 021 US15, FR-096) — the 12-species subgingival panel. */
export const PANEL_CODES = ['aa', 'pg', 'tf', 'td', 'pi', 'pm', 'fn', 'cr', 'en', 'ec', 'cs', 'total'] as const;
export type PanelCode = (typeof PANEL_CODES)[number];

export interface MicrobiologySample {
  id: string;
  patient_id: string;
  branch_id: string;
  sample_date: string;
  sites: string | null;
  laboratory: string | null;
  counts: Partial<Record<PanelCode, number>>;
  notes: string | null;
  recorded_by: { id: string; name: string };
  created_at: string;
  updated_at: string;
}

export interface MicrobiologySampleInput {
  sample_date: string;
  sites?: string | null;
  laboratory?: string | null;
  counts?: Partial<Record<PanelCode, number>>;
  notes?: string | null;
}

export const microbiologyApi = {
  listForPatient: (patientId: string) => api.get<MicrobiologySample[]>(`/patients/${patientId}/microbiology-samples`).then((r) => r.data),
  get: (id: string) => api.get<MicrobiologySample>(`/microbiology-samples/${id}`).then((r) => r.data),
  create: (patientId: string, body: MicrobiologySampleInput) =>
    api.post<MicrobiologySample>(`/patients/${patientId}/microbiology-samples`, body).then((r) => r.data),
  update: (id: string, body: Partial<MicrobiologySampleInput>) => api.put<MicrobiologySample>(`/microbiology-samples/${id}`, body).then((r) => r.data),
  remove: (id: string) => api.delete(`/microbiology-samples/${id}`).then(() => undefined),
};
