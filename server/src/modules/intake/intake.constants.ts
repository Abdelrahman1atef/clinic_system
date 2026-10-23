import { INTAKE_FIELD_NAMES } from '../../shared/intake';
import { isoDate } from '../../shared/time';

/** Stored as `audit_logs.entity_type` for the entries the intake service records itself (020 research R6). */
export const INTAKE_ENTITY_TYPE = 'visit_intake';

/** The body of `PUT …/intake` — the whole intake (contracts/endpoints.md *Saving*). */
export const INTAKE_BODY_FIELDS = [...INTAKE_FIELD_NAMES, 'glucose_timing', 'notes'] as const;

/**
 * Appointment statuses that take an intake at the desk, on the appointment's own day only (MVP §9 rule 18); 039 (MVP v1.35 §8
 * rule 22): a patient paying at the desk too.
 */
export const DESK_STATUSES: readonly string[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'];

/**
 * MVP §9 rule 18: a scheduled, confirmed or checked-in appointment dated today (the branch's day), or an
 * appointment whose visit is in progress. Completed, cancelled and no-show appointments are read-only.
 */
export const canSaveOnAppointment = (appointment: { status: string; date: Date | string }, today: string): boolean => {
  if (appointment.status === 'in_progress') return true;
  const day = typeof appointment.date === 'string' ? appointment.date.slice(0, 10) : isoDate(appointment.date);
  return DESK_STATUSES.includes(appointment.status) && day === today;
};

/** MVP §9 rule 18: only an in-progress visit; a completed or cancelled visit's intake is read-only for everyone. */
export const canSaveInVisit = (encounter: { status: string }): boolean => encounter.status === 'in_progress';
