import type * as appointmentsApi from '../../../api/appointments';
import { localToday } from '../../../utils/date';
import { adminUser } from '../../mocks/api';

type Card = appointmentsApi.TodayCard;
type Status = Card['appointment']['status'];

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** 041: one Today card with the waiting-room fields (ticket, check-in user, call, fee payments). */
export const waitingCard = (id: string, status: Status, extra: Partial<Card> & { ticket?: number | null; calledAt?: string | null; callCount?: number } = {}): Card => {
  const { ticket = null, calledAt = null, callCount = 0, ...rest } = extra;
  const arrived = !['scheduled', 'confirmed'].includes(status);
  return {
    appointment: {
      id, appointment_number: `APT-${id}`, status, start_time: '09:00', end_time: '09:30', type: 'new',
      check_in_time: arrived ? minutesAgo(12) : null, ticket_number: ticket, called_at: calledAt, call_count: callCount,
    },
    patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: `مريض ${id}`, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
    provider: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا الطبيبة' },
    room: { id: 'r1', name: 'Room 1' },
    encounter: status === 'in_progress' || status === 'completed' ? { id: `e-${id}`, status: status === 'in_progress' ? 'in_progress' : 'completed', start_time: minutesAgo(8), follow_up_needed: false, follow_up_date: null } : null,
    has_intake: false,
    visit_category: 'new_consultation',
    checked_in_by: arrived ? { id: 'u3', name: 'Rana Reception', name_ar: null, employee_number: 'R-07' } : null,
    fee_payments: null,
    ...rest,
  } as Card;
};

export const waitingBoard = (cards: Card[], callMode: appointmentsApi.CallMode = 'table'): appointmentsApi.TodayData => ({
  date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], cards, call_mode: callMode,
});

/** The desk: the owner's grants plus collecting at the desk. */
export const deskUser = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read', 'invoices:create', 'payments:create', 'payments:read'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all', 'payments:create': 'all', 'payments:read': 'all' },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};
