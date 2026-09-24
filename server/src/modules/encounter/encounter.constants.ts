import { $Enums } from '@prisma/client';

export const ENCOUNTER_STATUSES = Object.values($Enums.EncounterStatus) as readonly $Enums.EncounterStatus[];
export const DIAGNOSIS_TYPES = Object.values($Enums.DiagnosisType) as readonly $Enums.DiagnosisType[];
export const DIAGNOSIS_SEVERITIES = Object.values($Enums.DiagnosisSeverity) as readonly $Enums.DiagnosisSeverity[];
export const PROCEDURE_STATUSES = Object.values($Enums.ProcedureStatus) as readonly $Enums.ProcedureStatus[];

export type EncounterStatus = $Enums.EncounterStatus;
export type DiagnosisType = $Enums.DiagnosisType;
export type DiagnosisSeverity = $Enums.DiagnosisSeverity;
export type ProcedureStatus = $Enums.ProcedureStatus;

/** Spec §9 rule 9 / research R5 — completion opens a reopen edge back to `in_progress` (full scope only). */
export const ENCOUNTER_TRANSITIONS: Record<EncounterStatus, readonly EncounterStatus[]> = {
  in_progress: ['completed', 'cancelled'],
  completed: ['in_progress'],
  cancelled: [],
};

export const ENCOUNTER_NUMBER_PREFIX = 'ENC-';
export const ENCOUNTER_NUMBER_WIDTH = 5;

/** Spec §9 rule 1: an encounter may only be opened from these appointment states. */
export const OPENABLE_APPOINTMENT_STATUSES = ['checked_in', 'in_progress'] as const;

export const ENCOUNTER_CREATE_FIELDS = ['appointment_id', 'patient_id', 'chief_complaint', 'clinical_notes', 'examination_notes'] as const;

export const ENCOUNTER_UPDATE_FIELDS = ['chief_complaint', 'clinical_notes', 'examination_notes', 'follow_up_needed', 'follow_up_date', 'follow_up_notes', 'provider_id'] as const;

export const DIAGNOSIS_FIELDS = ['name', 'code', 'type', 'severity', 'description', 'notes'] as const;

/** 011 research R2: `treatment_plan_id` is derived from the planned-item link, never client-supplied —
 * it is deliberately absent here (the validator still accepts it on the wire so old clients don't 400). */
export const PROCEDURE_CREATE_FIELDS = [
  'service_id', 'name', 'description', 'tooth_number', 'tooth_surface', 'quantity', 'unit_price', 'discount',
  'planned_procedure_id', 'notes',
] as const;

export const PROCEDURE_UPDATE_FIELDS = [...PROCEDURE_CREATE_FIELDS, 'status', 'provider_id'] as const;
