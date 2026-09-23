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
export const TOOTH_UPDATE_FIELDS = ['status', 'notes'] as const;
export const CONDITION_CREATE_FIELDS = ['condition', 'severity', 'surfaces', 'description', 'encounter_id'] as const;
export const CONDITION_UPDATE_FIELDS = ['surfaces', 'severity', 'description', 'status'] as const;
export const CONDITION_BULK_FIELDS = ['tooth_ids', 'condition', 'severity', 'description', 'encounter_id'] as const;

/** Spec §10 rule 9 (v1.2): a bulk add covers at most every tooth a chart can hold (32 + 20). */
export const MAX_BULK_TEETH = 52;
