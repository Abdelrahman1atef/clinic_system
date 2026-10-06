/**
 * 021 US11 (FR-071-078, MVP v1.16 §10 rule P19): client-only helpers for `PerioAssessmentCard` — the suggestion
 * itself is always computed on the server (`shared/perio-assessment.ts`), never mirrored here.
 */
import type { PerioAssessment, PerioDiagnosisValue, PerioExtentValue, PerioGradeValue, PerioStageValue, RecallInterval } from '../../api/perio';

export const CONFIRMABLE_FIELDS = ['diagnosis', 'stage', 'extent', 'grade'] as const;
export type ConfirmableField = (typeof CONFIRMABLE_FIELDS)[number];

export const DIAGNOSIS_OPTIONS: PerioDiagnosisValue[] = ['health', 'gingivitis', 'periodontitis'];
export const STAGE_OPTIONS: PerioStageValue[] = ['stage_1', 'stage_2', 'stage_3', 'stage_4'];
export const EXTENT_OPTIONS: PerioExtentValue[] = ['localized', 'generalized', 'molar_incisor'];
export const GRADE_OPTIONS: PerioGradeValue[] = ['grade_a', 'grade_b', 'grade_c'];

/**
 * P19 — the ICD-10-CM code *Add to findings* seeds, from the confirmed values (health has no code: it is not a
 * finding). `null` when the confirmed assessment does not map to one code (e.g. gingivitis has no stage/extent).
 */
export const findingCodeFor = (a: Pick<PerioAssessment, 'diagnosis' | 'stage' | 'extent'>): string | null => {
  if (a.diagnosis === 'gingivitis') return 'K05.10';
  if (a.diagnosis !== 'periodontitis' || !a.stage) return null;
  const severity = a.stage === 'stage_1' ? '1' : a.stage === 'stage_2' ? '2' : '3'; // slight / moderate / severe (III-IV both severe)
  const pattern = a.extent === 'localized' ? '1' : '2'; // localised / generalised-or-molar-incisor
  return `K05.3${pattern}${severity}`;
};

/** Whether a confirmed value differs from the suggested one for this field (an override needing a reason). */
export const isOverride = (field: ConfirmableField, confirmedValue: string | null, suggested: PerioAssessment['suggested']): boolean =>
  confirmedValue != null && confirmedValue !== (suggested as unknown as Record<string, string | null>)[field];

/** Whether the periodontitis path needs every confirmable field before `confirm`, or just the diagnosis. */
export const requiredFieldsFor = (diagnosis: PerioDiagnosisValue | null): readonly ConfirmableField[] =>
  diagnosis === 'periodontitis' ? CONFIRMABLE_FIELDS : ['diagnosis'];

export const RECALL_LABEL_KEY: Record<RecallInterval, string> = {
  3: 'perio.recall.months_3', 4: 'perio.recall.months_4', 6: 'perio.recall.months_6', 9: 'perio.recall.months_9', 12: 'perio.recall.months_12',
};
