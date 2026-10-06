import { $Enums } from '@prisma/client';
import { AppError } from '../../shared/errors';

export type PerioStatus = $Enums.PerioExamStatus;
export const PERIO_STATUSES = Object.values($Enums.PerioExamStatus) as readonly PerioStatus[];

/** Spec §18 Periodontal Exam states (research R2): draft -> completed -> draft (reopen needs perio_chart:reopen). */
export const PERIO_TRANSITIONS: Record<PerioStatus, readonly PerioStatus[]> = {
  draft: ['completed'],
  completed: ['draft'],
};

export const assertPerioTransition = (from: PerioStatus, to: PerioStatus): void => {
  if (!PERIO_TRANSITIONS[from].includes(to)) {
    throw new AppError(409, 'errors.invalid_perio_transition', undefined, { from, to });
  }
};

/** Header fields a caller may send (mass-assignment guard). */
export const EXAM_FIELDS = ['exam_date', 'examiner_id', 'encounter_id', 'notes', 'exam_type', 'exam_type_label'] as const;

export const MAX_EXAM_NOTES = 2000;
export const MAX_TOOTH_NOTES = 500;
export const MAX_EXAM_TYPE_LABEL = 60;
export const FIRST_TOOTH = 1;
export const LAST_TOOTH = 32;

export const DEPTH_RANGE = { min: 0, max: 15 } as const;
export const MARGIN_RANGE = { min: -5, max: 10 } as const;
export const GRADE_RANGE = { min: 0, max: 3 } as const;
/** v1.16 rule P12: keratinised tissue width (mm) and Miller recession class per side. */
export const KTW_RANGE = { min: 0, max: 15 } as const;
export const MILLER_RANGE = { min: 1, max: 4 } as const;
/** v1.16 rule P10: plaque index, gingival index, Mombelli mPI / mBI — 0 to 3. */
export const INDEX03_RANGE = { min: 0, max: 3 } as const;

export type PerioExamType = $Enums.PerioExamType;
export const EXAM_TYPES = Object.values($Enums.PerioExamType) as readonly PerioExamType[];

export type ImplantPerioStatus = $Enums.ImplantPerioStatus;
export const IMPLANT_STATUSES = Object.values($Enums.ImplantPerioStatus) as readonly ImplantPerioStatus[];

export type GingivalPhenotype = $Enums.GingivalPhenotype;
export const PHENOTYPES = Object.values($Enums.GingivalPhenotype) as readonly GingivalPhenotype[];

/**
 * 021 US10 (FR-067, research R21): the layers a draft exam may copy from the patient's last completed exam —
 * matches the `perio_tooth_readings_copied_layers_check` constraint (021 T091) exactly.
 */
export const COPY_LAYERS = ['skipped', 'mobility', 'furcation', 'pd', 'gm', 'bleeding', 'plaque'] as const;

/** v1.16 rule P20 — the five recall intervals a clinician may pick. */
export const RECALL_INTERVALS = [3, 4, 6, 9, 12] as const;

/** v1.16 rule P19 — risk-factor enums (also Prisma enums, repeated here for validators that don't import Prisma). */
export const SMOKING_STATUSES = Object.values($Enums.SmokingStatus);
export const DIABETES_STATUSES = Object.values($Enums.DiabetesStatus);
export const PERIO_DIAGNOSES = Object.values($Enums.PerioDiagnosis);
export const PERIO_STAGES = Object.values($Enums.PerioStage);
export const PERIO_EXTENTS = Object.values($Enums.PerioExtent);
export const PERIO_GRADES = Object.values($Enums.PerioGrade);
export type CopyLayer = (typeof COPY_LAYERS)[number];
