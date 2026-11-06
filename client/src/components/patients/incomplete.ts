/** What decides whether a patient's details are incomplete: the API's flag when the caller has it, else the two fields. */
export interface IncompleteSource {
  details_incomplete?: boolean;
  date_of_birth?: string | null;
  gender?: string | null;
}

/**
 * Whether the *Incomplete* badge shows for this patient. Live walk 2026-10-20: a caller carrying neither the flag nor the
 * fields (a follow-up row's patient) knows nothing — unknown is not incomplete. 064: separate from the badge so a strip can
 * tell, before rendering, whether it has anything to show.
 */
export const isIncomplete = (patient: IncompleteSource): boolean => {
  const hasFields = 'date_of_birth' in patient || 'gender' in patient;
  return !!(patient.details_incomplete ?? (hasFields && (!patient.date_of_birth || !patient.gender)));
};
