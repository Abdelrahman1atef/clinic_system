import { $Enums } from '@prisma/client';

export const WAITLIST_STATUSES = Object.values($Enums.WaitlistStatus) as readonly $Enums.WaitlistStatus[];
export const WAITLIST_PREFERRED_TIMES = Object.values($Enums.WaitlistPreferredTime) as readonly $Enums.WaitlistPreferredTime[];
export type WaitlistStatus = $Enums.WaitlistStatus;

/** Spec §18: Waiting -> Contacted -> Booked -> (Expired). */
export const WAITLIST_TRANSITIONS: Record<WaitlistStatus, readonly WaitlistStatus[]> = {
  waiting: ['contacted', 'booked', 'expired'],
  contacted: ['booked', 'waiting', 'expired'],
  booked: [],
  expired: ['waiting'],
};

export const WAITLIST_CREATE_FIELDS = ['branch_id', 'patient_id', 'provider_id', 'preferred_date', 'preferred_time', 'service_id', 'notes', 'priority'] as const;
export const WAITLIST_UPDATE_FIELDS = ['provider_id', 'preferred_date', 'preferred_time', 'service_id', 'notes', 'priority', 'status'] as const;
