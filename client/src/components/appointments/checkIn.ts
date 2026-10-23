import type { AppointmentStatus } from '../../api/appointments';

/**
 * 039 (MVP v1.35 §8 rule 22): what a check-in toast says — the waiting room, or the desk while the consultation is due (the
 * server's answer decides: `awaiting_payment` or `checked_in`).
 */
export const checkedInMessageKey = (status: AppointmentStatus) =>
  status === 'awaiting_payment' ? 'appointments.awaiting_payment_patient' : 'appointments.checked_in_patient';
