import type { PerioExamDetail, PerioExamRow, PerioSite, PerioTooth } from '../../../api/perio';

export const site = (over: Partial<PerioSite> = {}): PerioSite => ({
  probing_depth: null, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null,
  plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null, ...over,
});

export const tooth = (n: number, over: Partial<PerioTooth> = {}): PerioTooth => ({
  tooth_number: n, skipped: false, implant: false, implant_status: null, mobility: null,
  furcation: { b: null, l: null, m: null, d: null },
  phenotype: null, ktw_b: null, ktw_l: null, miller_b: null, miller_l: null,
  cej_visible_b: null, cej_visible_l: null, step_b: null, step_l: null,
  cairo_b: null, cairo_l: null, copied_layers: [],
  notes: null, updated_at: '2026-09-30T08:00:00.000Z', sites: {}, ...over,
});

export const examDetail = (over: Partial<PerioExamDetail> = {}, teeth: Record<number, Partial<PerioTooth>> = {}): PerioExamDetail => ({
  id: 'e1',
  exam_date: '2026-09-30',
  status: 'draft',
  exam_type: 'initial',
  exam_type_label: null,
  examiner: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  encounter_id: null,
  summary: {
    bop_pct: null, mean_pd: null, mean_cal: null, sites_ge4: 0, sites_ge6: 0, mobile_teeth: 0, furcation_teeth: 0, measured_teeth: 0, measured_sites: 0,
    plaque_pct: null, mean_pi: null, mean_gi: null, mean_mpi: null, mean_mbi: null, recession_sites: null, live: true,
  },
  indices: [],
  completed_at: null,
  branch_id: 'br1',
  patient_id: 'p1',
  examiner_id: 'u2',
  notes: null,
  was_completed: false,
  completed_by: null,
  created_at: '2026-09-30T08:00:00.000Z',
  updated_at: '2026-09-30T08:00:00.000Z',
  teeth: Array.from({ length: 32 }, (_, i) => tooth(i + 1, teeth[i + 1])),
  ...over,
});

export const examRow = (over: Partial<PerioExamRow> = {}): PerioExamRow => ({
  id: 'e1',
  exam_date: '2026-09-30',
  status: 'completed',
  exam_type: 'initial',
  exam_type_label: null,
  examiner: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  encounter_id: null,
  summary: {
    bop_pct: 20, mean_pd: 3, mean_cal: 3.5, sites_ge4: 5, sites_ge6: 1, mobile_teeth: 0, furcation_teeth: 0, measured_teeth: 28, measured_sites: 168,
    plaque_pct: null, mean_pi: null, mean_gi: null, mean_mpi: null, mean_mbi: null, recession_sites: null,
  },
  indices: [],
  completed_at: '2026-09-30T10:00:00.000Z',
  ...over,
});
