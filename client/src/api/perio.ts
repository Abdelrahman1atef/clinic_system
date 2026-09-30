import api from './client';
import type { FurcationEntrance, SiteCode } from '../components/perio/metrics';

export type PerioExamStatus = 'draft' | 'completed';

export interface PerioSummaryFigures {
  bop_pct: number | null;
  mean_pd: number | null;
  mean_cal: number | null;
  sites_ge4: number;
  sites_ge6: number;
  mobile_teeth: number;
  furcation_teeth: number;
  measured_teeth: number;
  measured_sites: number;
  /** Present on a draft: the figures are computed live, not fixed. */
  live?: boolean;
}

export interface PerioExaminer {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface PerioExamRow {
  id: string;
  exam_date: string;
  status: PerioExamStatus;
  examiner: PerioExaminer;
  encounter_id: string | null;
  summary: PerioSummaryFigures | null;
  completed_at: string | null;
}

export interface PerioSite {
  probing_depth: number | null;
  gingival_margin: number | null;
  bleeding: boolean;
  suppuration: boolean;
  attachment_level: number | null;
}

export interface PerioTooth {
  tooth_number: number;
  skipped: boolean;
  implant: boolean;
  mobility: number | null;
  furcation: Record<FurcationEntrance, number | null>;
  notes: string | null;
  updated_at: string;
  /** Only the sites that have been saved. */
  sites: Partial<Record<SiteCode, PerioSite>>;
}

export interface PerioExamDetail extends PerioExamRow {
  branch_id: string;
  patient_id: string;
  examiner_id: string;
  notes: string | null;
  was_completed: boolean;
  completed_by: string | null;
  created_at: string;
  updated_at: string;
  teeth: PerioTooth[];
}

export interface SaveToothSite {
  probing_depth?: number | null;
  gingival_margin?: number | null;
  bleeding?: boolean;
  suppuration?: boolean;
}

export interface SaveToothBody {
  skipped?: boolean;
  mobility?: number | null;
  furcation?: Partial<Record<FurcationEntrance, number | null>>;
  notes?: string | null;
  sites?: Partial<Record<SiteCode, SaveToothSite>>;
  expected_updated_at?: string;
}

export interface SaveToothResult {
  tooth: PerioTooth;
  overwritten: boolean;
}

export interface StartExamInput {
  encounter_id?: string | null;
  exam_date?: string;
  examiner_id?: string | null;
  notes?: string | null;
}

export type UpdateExamInput = StartExamInput;

export const list = async (patientId: string): Promise<PerioExamRow[]> => {
  const data = await api.get<PerioExamRow[] | { items: PerioExamRow[] }>(`/patients/${patientId}/perio-exams`);
  const body = data.data;
  return Array.isArray(body) ? body : (body?.items ?? []);
};

export const create = async (patientId: string, input: StartExamInput = {}): Promise<PerioExamDetail> =>
  (await api.post<PerioExamDetail>(`/patients/${patientId}/perio-exams`, input)).data;

export const get = async (id: string): Promise<PerioExamDetail> => (await api.get<PerioExamDetail>(`/perio-exams/${id}`)).data;

export const update = async (id: string, input: UpdateExamInput): Promise<PerioExamDetail> =>
  (await api.put<PerioExamDetail>(`/perio-exams/${id}`, input)).data;

export const saveTooth = async (id: string, toothNumber: number, body: SaveToothBody): Promise<SaveToothResult> =>
  (await api.put<SaveToothResult>(`/perio-exams/${id}/teeth/${toothNumber}`, body)).data;

export const complete = async (id: string): Promise<PerioExamDetail> => (await api.post<PerioExamDetail>(`/perio-exams/${id}/complete`)).data;

export const reopen = async (id: string): Promise<PerioExamDetail> => (await api.post<PerioExamDetail>(`/perio-exams/${id}/reopen`)).data;

export const remove = async (id: string): Promise<{ id: string; deleted_at: string }> =>
  (await api.delete<{ id: string; deleted_at: string }>(`/perio-exams/${id}`)).data;

/** The tooth inputs `summarize` / `compareExams` read (an exam detail's teeth already have that shape). */
export const toInputs = (teeth: readonly PerioTooth[]) => teeth;
