import { $Enums } from '@prisma/client';

export const ENCOUNTER_STATUSES = Object.values($Enums.EncounterStatus) as readonly $Enums.EncounterStatus[];
export const DIAGNOSIS_TYPES = Object.values($Enums.DiagnosisType) as readonly $Enums.DiagnosisType[];
export const DIAGNOSIS_SEVERITIES = Object.values($Enums.DiagnosisSeverity) as readonly $Enums.DiagnosisSeverity[];
export const FINDING_KINDS = Object.values($Enums.ClinicalFindingKind) as readonly $Enums.ClinicalFindingKind[];
export const CERTAINTIES = Object.values($Enums.DiagnosisCertainty) as readonly $Enums.DiagnosisCertainty[];
export const PROCEDURE_STATUSES = Object.values($Enums.ProcedureStatus) as readonly $Enums.ProcedureStatus[];
export const PROCEDURE_EXECUTION_PROGRESS = Object.values($Enums.ProcedureExecutionProgress);

export type EncounterStatus = $Enums.EncounterStatus;
export type DiagnosisType = $Enums.DiagnosisType;
export type DiagnosisSeverity = $Enums.DiagnosisSeverity;
export type ProcedureStatus = $Enums.ProcedureStatus;
export type FindingKind = $Enums.ClinicalFindingKind;
export type Certainty = $Enums.DiagnosisCertainty;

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

/** 021 research R11 (MVP v1.16 §9 rule 20): the only fields `PUT /encounters/:id/follow-up` writes. */
export const ENCOUNTER_FOLLOW_UP_FIELDS = ['follow_up_needed', 'follow_up_date', 'follow_up_notes'] as const;

/** 017: a finding is a diagnosis row of one of four kinds (spec §9 v1.10). `kind` and `catalog_item_id` are create-only.
 * 021 US7 (MVP v1.16 §9): + `laterality`, the side of a finding without teeth. */
export const DIAGNOSIS_FIELDS = [
  'kind', 'catalog_item_id', 'name', 'name_ar', 'code', 'type', 'certainty', 'severity', 'tooth_numbers', 'laterality', 'description', 'notes',
] as const;

/** 021 US7 (FR-048): left, right, both or not specified. */
export const FINDING_LATERALITIES = Object.values($Enums.FindingLaterality) as readonly $Enums.FindingLaterality[];

/** Refused on update (400 `errors.finding_kind_immutable`) — remove the finding and add another. */
export const DIAGNOSIS_UPDATE_IMMUTABLE = ['kind', 'catalog_item_id'] as const;

/** Snapshot fields: editable only on free-text findings (no catalogue link). */
export const DIAGNOSIS_SNAPSHOT_FIELDS = ['name', 'name_ar', 'code'] as const;

/** Kinds that need `encounters:update`; symptoms and signs also accept `encounters:record_findings`. */
export const DIAGNOSER_KINDS: readonly FindingKind[] = ['diagnosis', 'chronic_condition'];

export const MAX_FINDING_TEETH = 52;

/** 011 research R2: `treatment_plan_id` is derived from the planned-item link, never client-supplied —
 * it is deliberately absent here (the validator still accepts it on the wire so old clients don't 400).
 * 051 (MVP v1.49 §9 rule 26): + `diagnosis_id`, the diagnosis the service treats. */
export const PROCEDURE_CREATE_FIELDS = [
  'service_id', 'name', 'description', 'tooth_number', 'tooth_surface', 'quantity', 'unit_price', 'discount',
  'planned_procedure_id', 'diagnosis_id', 'notes',
  // 058 (MVP v1.58 §9, US4): emergency work recorded before an additional cost is approved - left off the visit invoice until it is.
  'additional_cost_request_id',
] as const;

/** 051 (MVP v1.49 §9 rule 26): a service links a finding of these kinds only — a chronic condition is history, not a reason. */
export const LINKABLE_DIAGNOSIS_KINDS: readonly FindingKind[] = ['diagnosis'];

/** 051 (rule 26): the most earlier diagnoses a visit offers its services. */
export const MAX_EARLIER_DIAGNOSES = 50;

export const PROCEDURE_UPDATE_FIELDS = [...PROCEDURE_CREATE_FIELDS, 'status', 'provider_id'] as const;
