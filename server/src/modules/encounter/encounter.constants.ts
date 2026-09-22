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

/** Spec §10 dental numbering (permanent 1–32, primary/deciduous 51–85 in the universal system used here). */
export const TOOTH_NUMBER_RANGES: readonly [number, number][] = [
  [1, 32],
  [51, 85],
];

export const TOOTH_SURFACES = ['M', 'O', 'D', 'B', 'L', 'I'] as const;
export type ToothSurface = (typeof TOOTH_SURFACES)[number];

/** Spec §9 rule 1: an encounter may only be opened from these appointment states. */
export const OPENABLE_APPOINTMENT_STATUSES = ['checked_in', 'in_progress'] as const;

export const ENCOUNTER_CREATE_FIELDS = ['appointment_id', 'patient_id', 'chief_complaint', 'clinical_notes', 'examination_notes'] as const;

export const ENCOUNTER_UPDATE_FIELDS = ['chief_complaint', 'clinical_notes', 'examination_notes', 'follow_up_needed', 'follow_up_date', 'follow_up_notes', 'provider_id'] as const;

export const DIAGNOSIS_FIELDS = ['name', 'code', 'type', 'severity', 'description', 'notes'] as const;

export const PROCEDURE_CREATE_FIELDS = [
  'service_id', 'name', 'description', 'tooth_number', 'tooth_surface', 'quantity', 'unit_price', 'discount',
  'treatment_plan_id', 'planned_procedure_id', 'notes',
] as const;

export const PROCEDURE_UPDATE_FIELDS = [...PROCEDURE_CREATE_FIELDS, 'status', 'provider_id'] as const;

export const isValidToothNumber = (n: number) => TOOTH_NUMBER_RANGES.some(([min, max]) => n >= min && n <= max);
