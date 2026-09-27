import * as encountersApi from '../../api/encounters';
import { isApiError } from '../../api/client';

/**
 * Starts the visit of an appointment and returns its id (013 B009-4, research R5). When the appointment
 * already has an open visit the server answers 409 with `{ encounter_id }` — that visit is returned instead
 * of an error, so *Start visit* simply resumes it.
 */
export const startVisitFromAppointment = async (appointmentId: string): Promise<string> => {
  try {
    return (await encountersApi.create({ appointment_id: appointmentId })).id;
  } catch (err) {
    const existing = isApiError(err) && err.status === 409 ? (err.details as { encounter_id?: unknown } | undefined)?.encounter_id : undefined;
    if (typeof existing === 'string') return existing;
    throw err;
  }
};
