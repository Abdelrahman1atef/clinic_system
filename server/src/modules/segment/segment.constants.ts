import type { $Enums } from '@prisma/client';

/**
 * 024 (MVP v1.19 §14 *Segmentation Amendment*, research R3–R6): the segment module's limits. One exported object whose
 * properties are read at call time (never copied into a local constant at import), so a test can lower one with
 * `jest.replaceProperty(SEGMENT_LIMITS, 'EXPORT_MAX_ROWS', 3)`.
 */
export const SEGMENT_LIMITS = {
  /** Rule 10: the preview's sample — the first patients by patient number. */
  SAMPLE_SIZE: 20,
  /** Rule 10: known values per field (`GET /segments/options`), the most frequent first. */
  OPTIONS_LIMIT: 200,
  /** Rule 11: the export's row cap (422 `segment.export_too_large` beyond it). */
  EXPORT_MAX_ROWS: 50_000,
};

/** contracts/endpoints.md: list pages (`skip` / `take`, 25 by default, at most 100). */
export const DEFAULT_PAGE_SIZE = 25;

/**
 * Rule 7's definitions as status lists (the SQL compiler binds them as values): a visit counts when completed; an
 * appointment is upcoming when scheduled or confirmed; a plan is open when presented, accepted or in progress. Open
 * invoices are `invoice.repository.ts` `OPEN_STATUSES` (§12 rule 24 — never re-listed here).
 */
export const COMPLETED_VISIT_STATUS = 'completed' satisfies $Enums.EncounterStatus;
export const UPCOMING_APPOINTMENT_STATUSES = ['scheduled', 'confirmed'] as const satisfies readonly $Enums.AppointmentStatus[];
export const OPEN_PLAN_STATUSES = ['presented', 'accepted', 'in_progress'] as const satisfies readonly $Enums.TreatmentPlanStatus[];
export const ACTIVE_PATIENT_STATUS = 'active' satisfies $Enums.PatientStatus;

/** The audit entity of a saved segment (registry `segments`; the export is recorded under it too). */
export const SEGMENT_ENTITY_TYPE = 'segment';

/** Rule 9: a segment's name and description lengths. */
export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 500;
