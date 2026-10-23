import { ABCDE, type AbcdeAnswers, type Lesion } from '../../api/derm';

/** 038 (MVP v1.34 §27.3 DM5): mirror of the server's rule — any one ABCDE answer yes, or a size of 6 mm or more. */
export const WARNING_SIZE_MM = 6;

export const hasWarningSigns = (answers: Partial<AbcdeAnswers>, sizeMm: number | null | undefined): boolean =>
  ABCDE.some((field) => answers[field] === 'yes') || (typeof sizeMm === 'number' && sizeMm >= WARNING_SIZE_MM);

/** A lesion is shown with the warning style when either flag is set and it is still active. */
export const isFlagged = (lesion: Pick<Lesion, 'status' | 'warning_abcde' | 'clinical_concern'>): boolean =>
  lesion.status === 'active' && (lesion.warning_abcde || lesion.clinical_concern);
