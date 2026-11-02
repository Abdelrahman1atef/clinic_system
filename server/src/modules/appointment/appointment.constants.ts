import { $Enums } from '@prisma/client';

export const APPOINTMENT_TYPES = Object.values($Enums.AppointmentType) as readonly $Enums.AppointmentType[];
export const APPOINTMENT_STATUSES = Object.values($Enums.AppointmentStatus) as readonly $Enums.AppointmentStatus[];
export const APPOINTMENT_PRIORITIES = Object.values($Enums.AppointmentPriority) as readonly $Enums.AppointmentPriority[];
export const APPOINTMENT_SOURCES = Object.values($Enums.AppointmentSource) as readonly $Enums.AppointmentSource[];
export type AppointmentStatus = $Enums.AppointmentStatus;
export type AppointmentType = $Enums.AppointmentType;

/**
 * Spec §8 "Valid Transitions" table — the moves a user may request. MVP v1.16 adds In-progress → Checked-in, which
 * only a cancelled visit makes (rule 15, `applyEncounterTransition`), never a user action.
 * 039 (MVP v1.35 §8 rule 22): a check-in lands in Awaiting payment while the consultation is due; Awaiting payment →
 * Checked-in is the paid check-in invoice's move (`admitAfterPayment`), the let-in's (`admitUnpaid`) or a check-in once
 * nothing is due any more.
 */
export const TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  scheduled: ['confirmed', 'checked_in', 'awaiting_payment', 'cancelled', 'no_show'], // MVP v1.5 §8: an unconfirmed arrival is checked in directly (013 B007-2)
  confirmed: ['checked_in', 'awaiting_payment', 'cancelled', 'no_show'],
  awaiting_payment: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_progress', 'no_show'],
  in_progress: ['completed'],
  completed: [],
  cancelled: ['scheduled'],
  no_show: ['scheduled'],
};

/** Statuses that still occupy the provider/room (conflict detection, spec §8 rule 1); 039: a patient paying at the desk too. */
export const BLOCKING_STATUSES: readonly AppointmentStatus[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress'];

/** Statuses a PUT may set directly; every other move goes through an action endpoint. */
export const PUT_STATUSES: readonly AppointmentStatus[] = ['confirmed', 'scheduled'];

export const APPOINTMENT_CREATE_FIELDS = [
  'branch_id', 'patient_id', 'provider_id', 'room_id', 'service_id', 'date', 'start_time', 'duration', 'type', 'priority',
  'chief_complaint', 'notes', 'source', 'rebooked_from', 'treatment_plan_id',
] as const;

/** MVP v1.16 §8 rule 17: what a booking may name as the appointment it replaces. */
export const REBOOKABLE_STATUSES: readonly AppointmentStatus[] = ['no_show', 'cancelled'];

/** MVP v1.16 §9 rule 1: a walk-in visit's appointment is an emergency unless the provider chose another type. */
export const WALK_IN_DEFAULT_TYPE: AppointmentType = 'emergency';

/** A walk-in late in the day ends at 23:59 at the latest (times are minutes of one day). */
export const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

export const APPOINTMENT_UPDATE_FIELDS = [
  'provider_id', 'room_id', 'service_id', 'date', 'start_time', 'duration', 'type', 'priority', 'chief_complaint', 'notes', 'source', 'status', 'treatment_plan_id',
] as const;

export const DEFAULT_DURATION = 30;
/** 015 R6: how far ahead *Next available* looks. */
export const NEXT_AVAILABLE_DAYS = 60;
export const NO_SHOW_FLAG_THRESHOLD = 3;
export const CACHE_TTL_SECONDS = 60;
export const CANCELLED_FOR_RESCHEDULE = 'rescheduled';

/** 021 research R7/R8: audit descriptions of the encounter-driven appointment changes (they name the visit). */
export const AUDIT_ENCOUNTER_CANCELLED = 'appointment.encounter_cancelled';
/** B4 (audit AUDT-02): the appointment moves a visit drives on its start and on its completion are recorded as appointment entries too. */
export const AUDIT_ENCOUNTER_STARTED = 'appointment.encounter_started';
export const AUDIT_ENCOUNTER_COMPLETED = 'appointment.encounter_completed';
export const AUDIT_WALK_IN = 'appointment.walk_in';
/** Owner 2026-10-23 (MVP v1.37 §8 rule 23): the desk's walk-in check-in — arrival now, no booking rules. */
export const AUDIT_WALK_IN_CHECKIN = 'appointment.walk_in_checkin';
/** 039 (MVP v1.35 §8 rule 22): the paid check-in invoice admitted the patient — the description names the invoice. */
export const AUDIT_ADMITTED_PAID = 'appointment.admitted_paid';

/** 039 (MVP v1.35 §8 rule 22): *Let in without payment* — the reason is required, 3–300 characters. */
export const UNPAID_REASON_MIN = 3;
export const UNPAID_REASON_MAX = 300;

// 026 (R17, FR-014): the key builders moved to shared/cache.ts (`availabilityPrefixes`, `appointmentsTodayKey`,
// `slotsKey`) so every key starts with its organisation.
