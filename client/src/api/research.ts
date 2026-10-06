import api from './client';

/** 021 US15 (FR-093) — the completed exam's periodontal attachment surface. */
export interface SurfaceAreas {
  exam_id: string;
  total_mm2: number;
  total_cm2: number;
  lost_mm2: number;
  lost_cm2: number;
  lost_percent: number;
  inflamed_mm2: number;
  inflamed_cm2: number;
  inflamed_percent: number;
}

export interface BlandAltman {
  bias: number;
  sd: number;
  lower_limit: number;
  upper_limit: number;
}

export interface LargestDifference {
  tooth: number;
  site: string;
  value1: number;
  value2: number;
  diff: number;
}

export interface CalibrationMeasure {
  n: number;
  icc: number | null;
  bland_altman: BlandAltman | null;
  largest_differences: LargestDifference[];
}

/** 021 US15 (FR-094) — ICC, Bland-Altman and the largest differences, per measure. */
export interface Calibration {
  exam_a: { id: string; exam_date: string; examiner: { id: string; name: string } };
  exam_b: { id: string; exam_date: string; examiner: { id: string; name: string } };
  days_apart: number;
  warning: string | null;
  measures: Record<'probing_depth' | 'gingival_margin' | 'attachment_level', CalibrationMeasure>;
}

/** 021 US15 (FR-095) — depth-change vs bleeding-change correlation and the bleeding association. */
export interface ChangeStatistics {
  exam_a: { id: string; exam_date: string };
  exam_b: { id: string; exam_date: string };
  depth_sites_compared: number;
  depth_change_vs_bleeding_change: { r: number; n: number; p: number } | null;
  bleeding_association: {
    table: { a: number; b: number; c: number; d: number };
    chi_square: number;
    df: number;
    p: number;
  };
}

export const surfaceAreas = (examId: string) => api.get<SurfaceAreas>(`/perio-exams/${examId}/surface-areas`).then((r) => r.data);

export const calibration = (examA: string, examB: string) =>
  api.get<Calibration>('/perio-analytics/calibration', { params: { exam_a: examA, exam_b: examB } }).then((r) => r.data);

export const change = (examA: string, examB: string) =>
  api.get<ChangeStatistics>('/perio-analytics/change', { params: { exam_a: examA, exam_b: examB } }).then((r) => r.data);

export const researchApi = { surfaceAreas, calibration, change };
