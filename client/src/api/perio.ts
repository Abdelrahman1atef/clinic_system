import api from './client';
import type { FurcationEntrance, SiteCode } from '../components/perio/metrics';

export type PerioExamStatus = 'draft' | 'completed';
/** v1.16 rule P14 — `custom` carries `exam_type_label`, every other type carries none. */
export type PerioExamType = 'initial' | 're_evaluation' | 'maintenance' | 'custom';
/** v1.16 rule P13 — Mombelli's indices and this status are recorded on implant readings only. */
export type ImplantPerioStatus = 'healthy' | 'mucositis' | 'peri_implantitis' | 'treated';
/** v1.16 rule P12 — the gingival phenotype of the recession set. */
export type GingivalPhenotype = 'thin' | 'medium' | 'thick';
/** v1.16 rule P10 — the index sets held anywhere in the exam. */
export type PerioIndexSet = 'plaque' | 'pi_gi' | 'implant_indices' | 'recession';
export type CairoType = 'RT1' | 'RT2' | 'RT3';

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
  /** v1.16 rule P11 — each null ("not recorded") when no site was assessed for it, never 0. */
  plaque_pct: number | null;
  mean_pi: number | null;
  mean_gi: number | null;
  mean_mpi: number | null;
  mean_mbi: number | null;
  recession_sites: number | null;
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
  exam_type: PerioExamType;
  exam_type_label: string | null;
  examiner: PerioExaminer;
  encounter_id: string | null;
  summary: PerioSummaryFigures | null;
  /** v1.16 rule P10 — the index sets held anywhere in the exam, in list order. */
  indices: PerioIndexSet[];
  completed_at: string | null;
}

export interface PerioSite {
  probing_depth: number | null;
  gingival_margin: number | null;
  /** Audit CLN-05 (D12): null = bleeding not recorded yet. */
  bleeding: boolean | null;
  suppuration: boolean;
  attachment_level: number | null;
  /** v1.16 rule P10 — O'Leary plaque, Silness-Loe PI, Loe-Silness GI, Mombelli mPI / mBI (implant-only). */
  plaque: boolean | null;
  plaque_index: number | null;
  gingival_index: number | null;
  mpi: number | null;
  mbi: number | null;
  /** v1.16 rule P12 — the gingival margin where it is apical to the CEJ, else 0; null without a margin. */
  recession: number | null;
}

export interface PerioTooth {
  tooth_number: number;
  skipped: boolean;
  implant: boolean;
  implant_status: ImplantPerioStatus | null;
  mobility: number | null;
  furcation: Record<FurcationEntrance, number | null>;
  // v1.16 rule P12 — the recession set.
  phenotype: GingivalPhenotype | null;
  ktw_b: number | null;
  ktw_l: number | null;
  miller_b: number | null;
  miller_l: number | null;
  cej_visible_b: boolean | null;
  cej_visible_l: boolean | null;
  step_b: boolean | null;
  step_l: boolean | null;
  /** P12 — computed, never stored. */
  cairo_b: CairoType | null;
  cairo_l: CairoType | null;
  /** P18 — layers copied from an earlier exam and not changed since. */
  copied_layers: string[];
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
  bleeding?: boolean | null;
  suppuration?: boolean;
  plaque?: boolean | null;
  plaque_index?: number | null;
  gingival_index?: number | null;
  mpi?: number | null;
  mbi?: number | null;
}

export interface SaveToothBody {
  skipped?: boolean;
  mobility?: number | null;
  furcation?: Partial<Record<FurcationEntrance, number | null>>;
  notes?: string | null;
  sites?: Partial<Record<SiteCode, SaveToothSite>>;
  expected_updated_at?: string;
  phenotype?: GingivalPhenotype | null;
  ktw_b?: number | null;
  ktw_l?: number | null;
  miller_b?: number | null;
  miller_l?: number | null;
  cej_visible_b?: boolean | null;
  cej_visible_l?: boolean | null;
  step_b?: boolean | null;
  step_l?: boolean | null;
  implant_status?: ImplantPerioStatus | null;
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
  exam_type?: PerioExamType;
  exam_type_label?: string | null;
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

/** 021 US10 (FR-067, research R21): the layers `POST`/`DELETE /perio-exams/:id/copy` accept. */
export const COPY_LAYERS = ['skipped', 'mobility', 'furcation', 'pd', 'gm', 'bleeding', 'plaque'] as const;
export type CopyLayer = (typeof COPY_LAYERS)[number];

export const copyLayers = async (id: string, layers: CopyLayer[], sourceExamId?: string): Promise<PerioExamDetail> =>
  (await api.post<PerioExamDetail>(`/perio-exams/${id}/copy`, { layers, source_exam_id: sourceExamId ?? null })).data;

export const undoCopy = async (id: string, layers: CopyLayer[]): Promise<PerioExamDetail> =>
  (await api.delete<PerioExamDetail>(`/perio-exams/${id}/copy`, { params: { layers: layers.join(',') } })).data;

// ---- assessment (021 US11, FR-071-078, research R22) ----------------------------------------------------

export type PerioAssessmentStatus = 'suggested' | 'confirmed';
export type PerioDiagnosisValue = 'health' | 'gingivitis' | 'periodontitis';
export type PerioStageValue = 'stage_1' | 'stage_2' | 'stage_3' | 'stage_4';
export type PerioExtentValue = 'localized' | 'generalized' | 'molar_incisor';
export type PerioGradeValue = 'grade_a' | 'grade_b' | 'grade_c';
export type SmokingStatus = 'none' | 'under_10' | 'ten_or_more';
export type DiabetesStatus = 'none' | 'hba1c_under_7' | 'hba1c_7_or_more';
export const RECALL_INTERVALS = [3, 4, 6, 9, 12] as const;
export type RecallInterval = (typeof RECALL_INTERVALS)[number];

export interface PerioAssessmentReason {
  field: string;
  rule: string;
  values?: Record<string, number | string | null>;
}

export interface PerioAssessmentSuggested {
  diagnosis: PerioDiagnosisValue | null;
  stage: PerioStageValue | null;
  extent: PerioExtentValue | null;
  grade: PerioGradeValue | null;
  recall_interval_months: RecallInterval;
  reasons: PerioAssessmentReason[];
  missing: string[];
}

export interface PerioAssessment {
  status: PerioAssessmentStatus;
  suggested: PerioAssessmentSuggested;
  diagnosis: PerioDiagnosisValue | null;
  stage: PerioStageValue | null;
  extent: PerioExtentValue | null;
  grade: PerioGradeValue | null;
  override_reasons: Record<string, string> | null;
  smoking: SmokingStatus | null;
  diabetes: DiabetesStatus | null;
  hba1c: number | null;
  hba1c_date: string | null;
  teeth_lost_perio: number | null;
  bone_loss_pct: number | null;
  recall_interval_months: RecallInterval | null;
  next_recall_date: string | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
}

export interface PerioAssessmentInput {
  smoking?: SmokingStatus | null;
  diabetes?: DiabetesStatus | null;
  hba1c?: number | null;
  hba1c_date?: string | null;
  teeth_lost_perio?: number | null;
  bone_loss_pct?: number | null;
  diagnosis?: PerioDiagnosisValue | null;
  stage?: PerioStageValue | null;
  extent?: PerioExtentValue | null;
  grade?: PerioGradeValue | null;
  override_reasons?: Record<string, string> | null;
  recall_interval_months?: RecallInterval | null;
  confirm?: boolean;
}

export const getAssessment = async (examId: string): Promise<PerioAssessment> =>
  (await api.get<PerioAssessment>(`/perio-exams/${examId}/assessment`)).data;

export const updateAssessment = async (examId: string, input: PerioAssessmentInput): Promise<PerioAssessment> =>
  (await api.put<PerioAssessment>(`/perio-exams/${examId}/assessment`, input)).data;

/** The tooth inputs `summarize` / `compareExams` read (an exam detail's teeth already have that shape). */
export const toInputs = (teeth: readonly PerioTooth[]) => teeth;

// ---- history (021 US12, FR-083, research R23) -------------------------------------------------------------

export interface PerioHistorySites {
  pd: (number | null)[];
  gm: (number | null)[];
  bop: boolean[];
  plaque: (boolean | null)[];
}

export interface PerioHistoryTooth {
  tooth_number: number;
  skipped: boolean;
  implant: boolean;
  mobility: number | null;
  sites: PerioHistorySites;
}

export interface PerioHistoryAssessment {
  stage: PerioStageValue | null;
  grade: PerioGradeValue | null;
  recall_interval_months: RecallInterval | null;
  next_recall_date: string | null;
}

export interface PerioHistoryExam {
  id: string;
  exam_date: string;
  exam_type: PerioExamType;
  exam_type_label: string | null;
  examiner: PerioExaminer;
  summary: PerioSummaryFigures | null;
  assessment: PerioHistoryAssessment | null;
  teeth: PerioHistoryTooth[];
}

export const history = async (patientId: string): Promise<PerioHistoryExam[]> =>
  (await api.get<{ exams: PerioHistoryExam[] }>(`/patients/${patientId}/perio-history`)).data.exams;
