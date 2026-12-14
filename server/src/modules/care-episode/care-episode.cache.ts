import { invalidateAvailability, invalidateDashboard, invalidatePrefix, patientPrefix, reportKey } from '../../shared/cache';

/** Invalidate operational reads after responsibility changes commit. All keys stay inside the affected tenant. */
export const invalidateResponsibilityCaches = async (input: {
  organization_id: string;
  branch_id: string;
  patient_id: string;
}) => {
  await Promise.all([
    // Appointment calendar, today board, and provider slot caches all share the branch availability namespace.
    invalidateAvailability(input.organization_id, input.branch_id),
    invalidateDashboard(input.organization_id, input.branch_id),
    invalidatePrefix(patientPrefix(input.organization_id, input.patient_id)),
    // Appointment/provider reports can include operational assignment; this prefix is organization scoped.
    invalidatePrefix(reportKey(input.organization_id)),
  ]);
};
