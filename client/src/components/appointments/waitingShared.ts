import { HeartPulse, Pill, ShieldAlert, UserX } from 'lucide-react';
import type * as appointmentsApi from '../../api/appointments';
import type { TodayGroup } from './todayGroups';

export const OPEN_ARRIVALS: readonly TodayGroup[] = ['awaiting_payment', 'waiting', 'in_chair'];
export const NON_ARRIVAL_GROUPS: readonly TodayGroup[] = ['not_arrived', 'closed'];
export const WAITING_FILTERS = ['waiting', 'closed', 'all'] as const;
export type WaitingFilter = (typeof WAITING_FILTERS)[number];

export const WAITING_GROUPS: Record<WaitingFilter, readonly TodayGroup[]> = {
  waiting: OPEN_ARRIVALS,
  closed: ['done'],
  all: [...OPEN_ARRIVALS, 'done'],
};

/** The patient alert icons of a waiting-room row (the waiting table). */
export const ALERTS = [
  { key: 'allergies', icon: ShieldAlert },
  { key: 'chronic', icon: HeartPulse },
  { key: 'medications', icon: Pill },
  { key: 'no_show', icon: UserX },
] as const;

/** By ticket; arrivals without one (before v1.40) after them, by arrival time. */
export const byTicket = (a: appointmentsApi.TodayCard, b: appointmentsApi.TodayCard) => {
  const ta = a.appointment.ticket_number ?? null;
  const tb = b.appointment.ticket_number ?? null;
  if (ta !== null && tb !== null) return ta - tb;
  if (ta !== null) return -1;
  if (tb !== null) return 1;
  return (a.appointment.check_in_time ?? '').localeCompare(b.appointment.check_in_time ?? '');
};
