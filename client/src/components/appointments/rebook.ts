import * as appointmentsApi from '../../api/appointments';

/**
 * 021 R9 (MVP v1.16 §8 rule 17): what the booking dialog needs to rebook a past no-show or cancelled appointment — the
 * same patient, provider, service, length, type and notes, linked to it (`rebooked_from`), at the provider's next free
 * time. Handed to `/appointments` as router state (`pages/Appointments.tsx` *BookingRequest*). Used by the appointment
 * dialog and by the no-show list of the appointment report (025 US4).
 */
export interface RebookingRequest {
  bookPatient: appointmentsApi.Appointment['patient'];
  providerId: string;
  serviceId?: string;
  /** Audit A2-2: shown by the booking's Service select when the service is not bookable any more. */
  serviceName?: string;
  duration: number;
  type: appointmentsApi.AppointmentType;
  notes?: string;
  rebookedFrom: { id: string; number: string };
  date?: string;
  startTime?: string;
}

export const rebookingRequest = async (a: appointmentsApi.Appointment): Promise<RebookingRequest> => {
  let next: appointmentsApi.NextAvailable | null = null;
  try {
    next = await appointmentsApi.nextAvailable({ provider_id: a.provider_id, duration: a.duration, ...(a.service_id ? { service_id: a.service_id } : {}) });
  } catch {
    next = null; // e.g. the provider left: the booking opens without a time (§21 *Appointment cycle* case 4)
  }
  return {
    bookPatient: a.patient,
    providerId: a.provider_id,
    serviceId: a.service_id ?? undefined,
    serviceName: a.service?.name ?? undefined,
    duration: a.duration,
    type: a.type,
    notes: a.notes ?? undefined,
    rebookedFrom: { id: a.id, number: a.appointment_number },
    date: next?.date,
    startTime: next?.start_time,
  };
};
