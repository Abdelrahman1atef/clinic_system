import { HeartPulse, Pill, ShieldAlert, UserX } from 'lucide-react';
import type * as appointmentsApi from '../../api/appointments';

/** The patient alert icons of a waiting-room row (the table and the doctor's list, 067). */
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
