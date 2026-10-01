import { $Enums } from '@prisma/client';
import { availabilityPrefixes } from '../../shared/cache';

export const APPOINTMENT_TYPES = Object.values($Enums.AppointmentType) as readonly $Enums.AppointmentType[];
export const APPOINTMENT_STATUSES = Object.values($Enums.AppointmentStatus) as readonly $Enums.AppointmentStatus[];
export const APPOINTMENT_PRIORITIES = Object.values($Enums.AppointmentPriority) as readonly $Enums.AppointmentPriority[];
export const APPOINTMENT_SOURCES = Object.values($Enums.AppointmentSource) as readonly $Enums.AppointmentSource[];
export type AppointmentStatus = $Enums.AppointmentStatus;
export type AppointmentType = $Enums.AppointmentType;

/**
 * Spec §8 "Valid Transitions" table — the moves a user may request. MVP v1.16 adds In-progress → Checked-in, which
 * only a cancelled visit makes (rule 15, `applyEncounterTransition`), never a user action.
 */
export const TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  scheduled: ['confirmed', 'checked_in', 'cancelled', 'no_show'], // MVP v1.5 §8: an unconfirmed arrival is checked in directly (013 B007-2)
  confirmed: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_progress', 'no_show'],
  in_progress: ['completed'],
  completed: [],
  cancelled: ['scheduled'],
  no_show: ['scheduled'],
};

/** Statuses that still occupy the provider/room (conflict detection, spec §8 rule 1). */
export const BLOCKING_STATUSES: readonly AppointmentStatus[] = ['scheduled', 'confirmed', 'checked_in', 'in_progress'];

/** Statuses a PUT may set directly; every other move goes through an action endpoint. */
export const PUT_STATUSES: readonly AppointmentStatus[] = ['confirmed', 'scheduled'];

export const APPOINTMENT_CREATE_FIELDS = [
  'branch_id', 'patient_id', 'provider_id', 'room_id', 'service_id', 'date', 'start_time', 'duration', 'type', 'priority',
  'chief_complaint', 'notes', 'source', 'rebooked_from',
] as const;

/** MVP v1.16 §8 rule 17: what a booking may name as the appointment it replaces. */
export const REBOOKABLE_STATUSES: readonly AppointmentStatus[] = ['no_show', 'cancelled'];

/** MVP v1.16 §9 rule 1: a walk-in visit's appointment is an emergency unless the provider chose another type. */
export const WALK_IN_DEFAULT_TYPE: AppointmentType = 'emergency';

/** A walk-in late in the day ends at 23:59 at the latest (times are minutes of one day). */
export const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

export const APPOINTMENT_UPDATE_FIELDS = [
  'provider_id', 'room_id', 'service_id', 'date', 'start_time', 'duration', 'type', 'priority', 'chief_complaint', 'notes', 'source', 'status',
] as const;

export const DEFAULT_DURATION = 30;
/** 015 R6: how far ahead *Next available* looks. */
export const NEXT_AVAILABLE_DAYS = 60;
export const NO_SHOW_FLAG_THRESHOLD = 3;
export const CACHE_TTL_SECONDS = 60;
export const CANCELLED_FOR_RESCHEDULE = 'rescheduled';

/** 021 research R7/R8: audit descriptions of the encounter-driven appointment changes (they name the visit). */
export const AUDIT_ENCOUNTER_CANCELLED = 'appointment.encounter_cancelled';
export const AUDIT_WALK_IN = 'appointment.walk_in';

export const cacheKeys = {
  branch: (branchId: string) => availabilityPrefixes(branchId)[0],
  today: (branchId: string, date: string) => `appt:${branchId}:today:${date}`,
  slots: (branchId: string, providerId: string, date: string, duration: number) => `slots:${branchId}:${providerId}:${date}:${duration}`,
  slotsPrefix: (branchId: string) => availabilityPrefixes(branchId)[1],
};
