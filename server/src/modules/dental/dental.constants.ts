import { $Enums } from '@prisma/client';

export const DENTAL_CHART_TYPES = Object.values($Enums.DentalChartType) as readonly $Enums.DentalChartType[];
export const TOOTH_STATUSES = Object.values($Enums.ToothStatus) as readonly $Enums.ToothStatus[];
export const TOOTH_CONDITION_TYPES = Object.values($Enums.ToothConditionType) as readonly $Enums.ToothConditionType[];
export const TOOTH_CONDITION_SEVERITIES = Object.values($Enums.ToothConditionSeverity) as readonly $Enums.ToothConditionSeverity[];
export const TOOTH_CONDITION_STATUSES = Object.values($Enums.ToothConditionStatus) as readonly $Enums.ToothConditionStatus[];
export const DENTAL_PROCEDURE_KINDS = Object.values($Enums.DentalProcedureKind) as readonly $Enums.DentalProcedureKind[];

export type DentalChartType = $Enums.DentalChartType;
export type ToothStatus = $Enums.ToothStatus;
export type ToothConditionType = $Enums.ToothConditionType;
export type ToothConditionSeverity = $Enums.ToothConditionSeverity;
export type ToothConditionStatus = $Enums.ToothConditionStatus;
export type DentalProcedureKind = $Enums.DentalProcedureKind;

/** Spec §10 rule 8 (v1.2): the tooth status a procedure of this kind leaves behind. */
export const STATUS_BY_KIND: Partial<Record<DentalProcedureKind, ToothStatus>> = { extraction: 'missing', implant: 'implant' };

/** Research R9: every edge among active/monitoring/treated is a valid transition. */
export const CONDITION_TRANSITIONS: Record<ToothConditionStatus, readonly ToothConditionStatus[]> = {
  active: ['monitoring', 'treated'],
  monitoring: ['active', 'treated'],
  treated: ['active', 'monitoring'],
};

/** Spec §10 rule 2: the age boundary between adult and child dentition. */
export const ADULT_AGE_THRESHOLD = 12;

export const CHART_UPDATE_FIELDS = ['notes', 'chart_type'] as const;
/** 021 US7 (MVP v1.16 §10 rule 17): a missing tooth has no chart mobility — the value and when and by whom go together. */
export const MOBILITY_CLEARED = { mobility: null, mobility_recorded_at: null, mobility_recorded_by: null } as const;
/** 021 US7 (MVP v1.16 §10 rule 18): the orthodontic markers of a tooth record. */
export const ORTHO_FIELDS = ['ortho_appliance', 'ortho_drift', 'ortho_vertical', 'ortho_rotated'] as const;
/** 021 US6 (MVP v1.16 §10): + the missing-tooth detail, kept only while the tooth is missing; US7: + chart mobility
 * (rule 17) and the orthodontic markers. */
export const TOOTH_UPDATE_FIELDS = ['status', 'notes', 'missing_detail', 'mobility', ...ORTHO_FIELDS] as const;
/** 021 US6: covered teeth — at most every position of one arch (16 permanent + 10 deciduous). */
export const MAX_COVERED_TEETH = 26;
/** 021 (MVP v1.16 §10 rule 14): a condition's detail — what each type allows is in shared/dental-rules.ts. */
export const CONDITION_DETAIL_FIELDS = ['detail', 'lesion_type', 'surface_details', 'secondary', 'under_crown'] as const;
export const CONDITION_CREATE_FIELDS = ['condition', 'severity', 'surfaces', 'description', 'encounter_id', ...CONDITION_DETAIL_FIELDS] as const;
export const CONDITION_UPDATE_FIELDS = ['surfaces', 'severity', 'description', 'status', ...CONDITION_DETAIL_FIELDS] as const;
export const CONDITION_BULK_FIELDS = ['tooth_ids', 'condition', 'severity', 'description', 'encounter_id', 'detail'] as const;
/** A bulk add is whole-tooth: it takes a `detail` only — these need one tooth's surfaces and are refused there. */
export const BULK_REFUSED_DETAIL_FIELDS = ['lesion_type', 'surface_details', 'secondary', 'under_crown'] as const;

/** Spec §10 rule 9 (v1.2): a bulk add covers at most every tooth a chart can hold (32 + 20). */
export const MAX_BULK_TEETH = 52;
