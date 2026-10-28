import type { AppointmentStatus, TodayCard } from '../../api/appointments';

/**
 * MVP v1.16 §8 rule 18: the board's groups, in order; `closed` (no-show / cancelled) is folded. 039 (MVP v1.35 §8 rule 22):
 * *At the desk — awaiting payment* sits between the arrival and the waiting room.
 */
export type TodayGroup = 'not_arrived' | 'awaiting_payment' | 'waiting' | 'in_chair' | 'done' | 'closed';

export const TODAY_GROUPS: readonly TodayGroup[] = ['not_arrived', 'awaiting_payment', 'waiting', 'in_chair', 'done', 'closed'];

const GROUP_OF: Record<AppointmentStatus, TodayGroup> = {
  scheduled: 'not_arrived',
  confirmed: 'not_arrived',
  awaiting_payment: 'awaiting_payment',
  checked_in: 'waiting',
  in_progress: 'in_chair',
  completed: 'done',
  no_show: 'closed',
  cancelled: 'closed',
};

export const groupOf = (status: AppointmentStatus): TodayGroup => GROUP_OF[status];

/**
 * 051 (MVP v1.49 §8 rules 18, 27): the doctor's waiting room — a provider whose appointments are their own (§20 (a)) — opens on
 * the visits still open and keeps the closed ones (*Done*) behind *Closed visits (n)*. Reception, the Owner and the Admin read the
 * whole clinic's board and take payments on *Done* rows, so they keep every group in view.
 */
export const isDoctorBoard = (isProvider: boolean, fullAppointmentRead: boolean) => isProvider && !fullAppointmentRead;

/** ui §4: a wait longer than this is shown in the warning colour. */
export const WAITING_WARNING_MINUTES = 20;

/** research R10: the board refreshes every 30 s while the tab is visible (FR-018: at least once a minute). */
export const POLL_INTERVAL_MS = 30_000;

/** Whole minutes from `iso` to `now` (never negative), or null without a start. */
export const minutesSince = (iso: string | null | undefined, now: number): number | null => {
  if (!iso) return null;
  const started = Date.parse(iso);
  return Number.isNaN(started) ? null : Math.max(0, Math.floor((now - started) / 60_000));
};

/**
 * The running time a card shows: minutes waiting since check-in, or minutes in the chair since the visit started. 039: a
 * patient paying at the desk shows the minutes since the arrival (`check_in_time`), with the same warning.
 */
export const timerOf = (card: TodayCard, now: number): { kind: 'awaiting_payment' | 'waiting' | 'in_chair'; minutes: number; warning: boolean } | null => {
  const group = groupOf(card.appointment.status);
  if (group === 'waiting' || group === 'awaiting_payment') {
    const minutes = minutesSince(card.appointment.check_in_time, now);
    return minutes === null ? null : { kind: group, minutes, warning: minutes > WAITING_WARNING_MINUTES };
  }
  if (group === 'in_chair' && card.encounter?.status === 'in_progress') {
    const minutes = minutesSince(card.encounter.start_time, now);
    return minutes === null ? null : { kind: 'in_chair', minutes, warning: false };
  }
  return null;
};

/**
 * Which of a patient's appointments of the day stands for "their appointment today" (FR-113, a search result opened in
 * the pre-visit panel): the visit under way first, then a wait (039: at the desk too), then what is still to come, then
 * what is done — the earliest of each. A cancelled or no-show appointment is not one.
 */
const PRESENCE_RANK: Partial<Record<AppointmentStatus, number>> = { in_progress: 0, checked_in: 1, awaiting_payment: 1, confirmed: 2, scheduled: 2, completed: 3 };

export const patientCardOf = (cards: readonly TodayCard[] | null | undefined, patientId: string): TodayCard | null =>
  (cards ?? [])
    .filter((card) => card.patient.id === patientId && PRESENCE_RANK[card.appointment.status] !== undefined)
    .sort((a, b) => PRESENCE_RANK[a.appointment.status]! - PRESENCE_RANK[b.appointment.status]! || a.appointment.start_time.localeCompare(b.appointment.start_time))[0] ?? null;

/** The patient's name in the interface language (the Arabic name when there is one). */
export const cardPatientName = (card: TodayCard, language: string) => (language.startsWith('ar') && card.patient.name_ar ? card.patient.name_ar : card.patient.name);

export const cardProviderName = (provider: TodayCard['provider'], language: string) =>
  language.startsWith('ar') && provider.name_ar ? provider.name_ar : provider.name;
