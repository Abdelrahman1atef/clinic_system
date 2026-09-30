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
export const EXAM_FIELDS = ['exam_date', 'examiner_id', 'encounter_id', 'notes'] as const;

export const MAX_EXAM_NOTES = 2000;
export const MAX_TOOTH_NOTES = 500;
export const FIRST_TOOTH = 1;
export const LAST_TOOTH = 32;

export const DEPTH_RANGE = { min: 0, max: 15 } as const;
export const MARGIN_RANGE = { min: -5, max: 10 } as const;
export const GRADE_RANGE = { min: 0, max: 3 } as const;
