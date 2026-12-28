import api, { ApiError, isApiError } from './client';
import type { ConditionDetail, DentalMaterial, LesionType, SurfaceDetails } from '../components/dental/rules';

export type { ConditionDetail, DentalMaterial, LesionType, SurfaceDetails };
/** 021 US6 (MVP v1.16 §10): what a missing tooth's gap looks like. */
export type MissingDetail = 'fresh_socket' | 'closed_gap';
/** 021 US7 (MVP v1.16 §10 rule 18): the orthodontic markers of a tooth. */
export type OrthoAppliance = 'bracket' | 'band';
export type OrthoDrift = 'mesial' | 'distal';
export type OrthoVertical = 'extrusion' | 'intrusion';

/**
 * 021 US7 (MVP v1.16 §10 rule 17, research R15): the mobility the chart shows — the newer of the chart's own value (with
 * who recorded it) and the last completed perio exam's (with the exam). The exam's value is sent only to Perio Chart readers.
 */
export type MobilityLatest =
  | { value: number; source: 'chart'; at: string; by: { id: string; name: string; name_ar: string | null } | null }
  | { value: number; source: 'perio'; at: string; exam_id: string; exam_date: string | null };
export type DentalChartType = 'adult' | 'child';
export type ToothStatus = 'present' | 'missing' | 'implant' | 'impacted' | 'unerupted';
export type ToothConditionType =
  | 'caries' | 'fracture' | 'abscess' | 'periodontitis' | 'erosion' | 'other'
  // MVP spec v1.2 (010 amendment A)
  | 'pulpitis' | 'pulp_necrosis' | 'periapical_lesion' | 'root_caries' | 'attrition' | 'abrasion'
  | 'abfraction' | 'calculus' | 'discoloration' | 'resorption' | 'retained_root'
  // MVP spec v1.16 (021 migration chart_depth)
  | 'crown_margin_leakage' | 'filling_defect' | 'open_contact' | 'peri_implant_mucositis' | 'peri_implantitis';
export type ToothConditionSeverity = 'mild' | 'moderate' | 'severe';
/** MVP spec v1.2 §10 Dental Procedure Kinds (010 amendment B), in spec order; v1.16 adds eleven (021 US6). */
export type DentalProcedureKind =
  | 'filling' | 'sealant' | 'crown' | 'veneer' | 'inlay_onlay' | 'root_canal' | 'post_core'
  | 'extraction' | 'implant' | 'bridge_abutment' | 'bridge_pontic' | 'scaling' | 'other'
  | 'crown_preparation' | 'endo_dressing' | 'root_filling_incomplete' | 'apicoectomy' | 'removable_partial_denture' | 'removable_full_denture'
  | 'healing_abutment' | 'locator_attachment' | 'bar_attachment' | 'locator_overdenture' | 'bar_overdenture';
export type ToothConditionStatus = 'active' | 'treated' | 'monitoring';

export interface DentalChart {
  id: string;
  patient_id: string;
  chart_type: DentalChartType;
  notes: string | null;
  last_updated_at: string;
  created_at: string;
}

export interface ToothCondition {
  id: string;
  /** Audit C4-18: who recorded it (null on a record from before the author was kept). */
  recorder?: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null;
  tooth_record_id: string;
  encounter_id: string | null;
  condition: ToothConditionType;
  surfaces: string[];
  severity: ToothConditionSeverity;
  description: string | null;
  status: ToothConditionStatus;
  diagnosed_at: string;
  resolved_at: string | null;
  encounter: { id: string; encounter_number: string } | null;
  /** 021 (MVP v1.16 §10 rule 14) — what the type allows (components/dental/rules.ts); absent or null = none recorded. */
  detail?: ConditionDetail | null;
  /** `periapical_lesion` only. */
  lesion_type?: LesionType | null;
  /** `caries` only: ICDAS 0–6 and radiographic depth per surface. */
  surface_details?: SurfaceDetails | null;
  /** `caries` only: at or under an existing restoration. */
  secondary?: boolean;
  /** `caries` only: under a crown. */
  under_crown?: boolean;
}

/** A condition write's answer: the saved condition and the rule 19 contradiction warnings (translation keys). */
export type SavedCondition = ToothCondition & { warnings?: string[] };

export interface Tooth {
  updated_at?: string;
  id: string;
  dental_chart_id: string;
  tooth_number: number;
  status: ToothStatus;
  notes: string | null;
  /** 021 US6: a socket or closed gap — only while the tooth is missing (absent or null = not recorded). */
  missing_detail?: MissingDetail | null;
  /** 021 US7: mobility 0–3 recorded on the chart, with when and by whom (absent on teeth read before 021). */
  mobility?: number | null;
  mobility_recorded_at?: string | null;
  mobility_recorded_by?: string | null;
  /** 021 US7: what the chart shows — see `MobilityLatest`; null = none recorded (or a missing tooth). */
  mobility_latest?: MobilityLatest | null;
  ortho_appliance?: OrthoAppliance | null;
  ortho_drift?: OrthoDrift | null;
  ortho_vertical?: OrthoVertical | null;
  ortho_rotated?: boolean;
  dentition: 'permanent' | 'deciduous' | null;
  type: 'incisor' | 'canine' | 'premolar' | 'molar' | null;
  universal_label: string;
  fdi: number;
  valid_surfaces: string[];
  conditions: ToothCondition[];
  /** Existing work: non-cancelled tooth procedures still linked to the tooth, oldest first (FR-036). */
  procedures: ToothWorkItem[];
  procedure_count: number;
  /** 011 FR-024/rule 11: open planned procedures on this tooth, present only for `treatment_plans:read`. */
  planned?: PlannedToothItem[];
}

/** 011 research R12 — one open planned procedure on a tooth, from a presented/accepted/in-progress plan. */
export interface PlannedToothItem {
  id: string;
  plan_id: string;
  plan_number: string;
  name: string;
  dental_kind: DentalProcedureKind | null;
  surfaces: string[];
  status: 'planned' | 'scheduled';
  scheduled_date: string | null;
}

export interface ToothWorkItem {
  id: string;
  kind: DentalProcedureKind;
  surfaces: string[];
  /** 021 US6 (MVP v1.16 §10 rule 15) — absent on rows read before 021. Free text kept from before 021 or for `other`. */
  material?: string | null;
  material_code?: DentalMaterial | null;
  parapulpal_pin?: boolean;
  /** Spanning work (dentures, overdentures, bars): every tooth it covers; the row sits on the lowest. */
  covered_teeth?: number[];
}

export interface ToothProcedureItem {
  id: string;
  kind: DentalProcedureKind;
  surfaces: string[];
  material: string | null;
  /** 021 US6. */
  material_code?: DentalMaterial | null;
  parapulpal_pin?: boolean;
  covered_teeth?: number[];
  shade: string | null;
  notes: string | null;
  performed_at: string;
  procedure: {
    id: string;
    name: string;
    status: string;
    performed_at: string;
    encounter: { id: string; encounter_number: string } | null;
    provider: { id: string; first_name: string; last_name: string } | null;
  };
}

export interface CreateChartInput {
  chart_type?: DentalChartType;
  encounter_id?: string;
}

export interface UpdateChartInput {
  notes?: string;
  chart_type?: DentalChartType;
  encounter_id?: string;
  /** 079: the chart's version (`last_updated_at`) as the client read it - required, the notes and type are replaced outright. */
  expected_updated_at?: string;
}

export interface UpdateToothInput {
  encounter_id?: string;
  /** Audit CLN-04: the `updated_at` of the record as it was read - a record changed since answers 409 (reload it). */
  expected_updated_at?: string;
  status?: ToothStatus;
  notes?: string;
  /** 021 US6: refused (422) unless the tooth is — or this write makes it — missing; null clears it. */
  missing_detail?: MissingDetail | null;
  /** 021 US7: 0–3, refused (422) on a missing tooth; null clears it. A save of 3 on an implant warns. */
  mobility?: number | null;
  ortho_appliance?: OrthoAppliance | null;
  ortho_drift?: OrthoDrift | null;
  ortho_vertical?: OrthoVertical | null;
  ortho_rotated?: boolean;
}

/** A tooth write's answer carries the save's rule 19 warnings (021). */
export type SavedTooth = Tooth & { warnings?: string[] };

/** 021: the detail a condition write may carry (the server refuses what the type does not allow, per field). */
export interface ConditionDetailInput {
  detail?: ConditionDetail | null;
  lesion_type?: LesionType | null;
  surface_details?: SurfaceDetails | null;
  secondary?: boolean;
  under_crown?: boolean;
}

export interface ConditionInput extends ConditionDetailInput {
  condition: ToothConditionType;
  severity: ToothConditionSeverity;
  surfaces?: string[];
  description?: string;
  encounter_id?: string;
}

/** Spec §10 rule 9 (v1.2): one whole-tooth condition on several teeth of a chart, all-or-nothing; 021: a `detail` only. */
export interface BulkConditionInput {
  tooth_ids: string[];
  condition: ToothConditionType;
  severity: ToothConditionSeverity;
  description?: string;
  encounter_id?: string;
  detail?: ConditionDetail;
}

export interface ConditionUpdateInput extends ConditionDetailInput {
  surfaces?: string[];
  severity?: ToothConditionSeverity;
  description?: string | null;
  status?: ToothConditionStatus;
}

export const getChart = async (patientId: string): Promise<DentalChart | null> => {
  try {
    return (await api.get<DentalChart>(`/patients/${patientId}/dental-chart`)).data;
  } catch (err) {
    if (isApiError(err) && (err as ApiError).status === 404) return null;
    throw err;
  }
};

export const initChart = async (patientId: string, body: CreateChartInput = {}): Promise<DentalChart> =>
  (await api.post<DentalChart>(`/patients/${patientId}/dental-chart`, body)).data;

export const updateChart = async (id: string, body: UpdateChartInput): Promise<DentalChart> =>
  (await api.put<DentalChart>(`/dental-charts/${id}`, body)).data;

export const listTeeth = async (chartId: string): Promise<Tooth[]> => (await api.get<Tooth[]>(`/dental-charts/${chartId}/teeth`)).data;

export const updateTooth = async (id: string, body: UpdateToothInput): Promise<SavedTooth> => (await api.put<SavedTooth>(`/teeth/${id}`, body)).data;

export const addCondition = async (toothId: string, body: ConditionInput): Promise<SavedCondition> =>
  (await api.post<SavedCondition>(`/teeth/${toothId}/conditions`, body)).data;

/** The created conditions, in chart order; the array also carries the save's rule 19 `warnings` (021). */
export const addConditionsBulk = async (chartId: string, body: BulkConditionInput): Promise<ToothCondition[] & { warnings?: string[] }> => {
  const { items, warnings } = (await api.post<{ items: ToothCondition[]; warnings?: string[] }>(`/dental-charts/${chartId}/conditions/bulk`, body)).data;
  return Object.assign(items, { warnings: warnings ?? [] });
};

/** 015 R12: the same status for several teeth of a chart in one request (unchanged teeth are skipped). */
export const setStatusBulk = async (chartId: string, toothIds: string[], status: ToothStatus, encounterId?: string): Promise<{ updated: Tooth[]; unchanged: number }> =>
  (await api.post<{ updated: Tooth[]; unchanged: number }>(`/dental-charts/${chartId}/teeth/status/bulk`, { tooth_ids: toothIds, status, ...(encounterId ? { encounter_id: encounterId } : {}) })).data;

export const updateCondition = async (id: string, body: ConditionUpdateInput): Promise<SavedCondition> =>
  (await api.put<SavedCondition>(`/tooth-conditions/${id}`, body)).data;

export const toothProcedures = async (toothId: string): Promise<ToothProcedureItem[]> =>
  (await api.get<ToothProcedureItem[]>(`/teeth/${toothId}/procedures`)).data;
