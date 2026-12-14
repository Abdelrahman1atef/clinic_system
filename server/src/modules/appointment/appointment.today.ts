/**
 * 021 research R10 (MVP v1.16 §8 rule 18): the Today board — a branch's appointments of one day as cards with the
 * patient (name, number, alert flags), the provider, the room, the check-in time and the visit's status and start.
 * The client groups them (Not arrived, At the desk — awaiting payment (039), Waiting, In chair, Done, No-show / Cancelled)
 * and keeps the timers.
 *
 * Card fields owned by other modules (the intake flag of feature 020; the visit category, follow-up count and coverage
 * of Part F) are registered here with one batch lookup per board, so this module imports none of them.
 *
 * 021 US16 (MVP v1.16 §8 rule 19): the dashboard's statistics are counted from the same rows and visit categories.
 */
import { logger } from '../../config/logger';
import { notFound } from '../../shared/errors';
import { personRef, type PersonRef } from '../../shared/person';
import { imageUrl } from '../../shared/images';
import { detailsIncomplete } from '../patient/patient.service';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import * as repo from './appointment.repository';
import { NO_SHOW_FLAG_THRESHOLD } from './appointment.constants';
import type { Actor, Scope } from './appointment.service';
import { worksIn } from '../branch/branch.service';

export interface TodayQuery {
  /** `YYYY-MM-DD`; the clinic's today when omitted. */
  date?: string;
  branch_id?: string;
  provider_id?: string;
}

/** What a registered card field sees of each appointment on the board. */
export interface TodayAppointmentRef {
  id: string;
  patient_id: string;
  provider_id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** The visit (the encounter that is not cancelled), when there is one. */
  encounter_id: string | null;
}

export interface TodayCardField {
  /** The card key this field fills (e.g. `has_intake`). */
  key: string;
  /** The value of a card the lookup does not mention — and of every card when the lookup fails (logged). */
  fallback: unknown;
  /** One lookup for the whole board: values by appointment id. */
  load: (appointments: TodayAppointmentRef[], actor: Actor) => Promise<Map<string, unknown>>;
}

const fields = new Map<string, TodayCardField>();

/** Module import = registration (as for the hub's summary sources). */
export const registerTodayCardField = (field: TodayCardField) => {
  fields.set(field.key, field);
};

/** Every registered field, or only the named ones (the statistics need the visit category alone). */
const loadFields = async (refs: TodayAppointmentRef[], actor: Actor, only?: readonly string[]) => {
  const wanted = [...fields.values()].filter((field) => !only || only.includes(field.key));
  const loaded = await Promise.all(
    wanted.map(async (field): Promise<[TodayCardField, Map<string, unknown>]> => {
      if (refs.length === 0) return [field, new Map()];
      try {
        return [field, await field.load(refs, actor)];
      } catch (error) {
        logger.error('today-board field failed', { key: field.key, error });
        return [field, new Map()];
      }
    })
  );
  return (appointmentId: string) =>
    Object.fromEntries(loaded.map(([field, values]) => [field.key, values.has(appointmentId) ? values.get(appointmentId) : field.fallback]));
};

const alertFlags = (patient: repo.BoardRow['patient']) => ({
  allergies: patient.allergies.length > 0,
  chronic: patient.chronic_conditions.length > 0,
  medications: patient.current_medications.length > 0,
  no_show: patient.no_show_count >= NO_SHOW_FLAG_THRESHOLD,
});

/** 041 (MVP v1.40 §8 rule 25): a staff member as the board names them — the interface-language name and the employee number. */
type StaffRef = PersonRef & { employee_number: string | null };

const toCard = (row: repo.BoardRow, extra: Record<string, unknown>, staff: Map<string, StaffRef>, timezone: string) => {
  const visit = row.encounters[0];
  return {
    appointment: {
      id: row.id,
      appointment_number: row.appointment_number,
      status: row.status,
      start_time: row.start_time,
      end_time: row.end_time,
      type: row.type,
      check_in_time: row.check_in_time,
      // 041 (rules 24, 26): the branch-day ticket (null before the first arrival or before v1.40) and the last call.
      ticket_number: row.ticket_number,
      called_at: row.called_at,
      call_count: row.call_count,
      // 046 (MVP v1.44 §8 rule 28): the day it was booked for, when it was checked in on another day.
      early_from_date: row.early_from_date,
    },
    timezone,
    opened_by: visit ? (staff.get(visit.created_by) ?? null) : null,
    // 041 (rule 25): who made the arrival.
    checked_in_by: row.checked_in_by ? (staff.get(row.checked_in_by) ?? null) : null,
    patient: {
      ...personRef(row.patient),
      patient_number: row.patient.patient_number,
      alert_flags: alertFlags(row.patient),
      // 021 US18 (contracts/endpoints.md): what the pre-visit panel's patient card shows before any other read.
      photo_url: imageUrl(`/patients/${row.patient.id}/photo`, row.patient.photo_key),
      nationality: row.patient.nationality,
      // 026 (D21, FR-048a): the Today board shows *Incomplete* on the pre-visit card too.
      details_incomplete: detailsIncomplete(row.patient),
    },
    // 021 US18 (MVP v1.16 §8 rule 19): the treating doctor's card — photo, specialty and usual room.
    provider: {
      ...personRef(row.provider),
      photo_url: imageUrl(`/users/${row.provider.id}/avatar`, row.provider.avatar),
      specialty: row.provider.specialty,
      // Owner's report 2026-11-23: the usual room only when it is in this appointment's branch (a doctor of two branches has one
      // usual room; on the other branch's board it would name a room the patient is not in).
      default_room: row.provider.default_room && row.provider.default_room.branch_id === row.branch_id
        ? { id: row.provider.default_room.id, name: row.provider.default_room.name }
        : null,
    },
    responsibility: {
      status: row.care_episode?.status ?? 'assignment_required',
      receptionist: row.care_episode?.receptionist ? personRef(row.care_episode.receptionist) : null,
    },
    room: row.room ? { id: row.room.id, name: row.room.name } : null,
    // The visit's status and start drive the *In chair* timer; the follow-up flag offers *Book follow-up* on done cards.
    encounter: visit
      ? {
          id: visit.id,
          status: visit.status,
          start_time: visit.start_time,
          follow_up_needed: visit.follow_up_needed,
          follow_up_date: visit.follow_up_date ? isoDate(visit.follow_up_date) : null,
        }
      : null,
    ...extra,
  };
};

export type TodayCard = ReturnType<typeof toCard>;

/**
 * Which appointments a board shows: the branch (the caller's by default) and day (the organisation's today by default),
 * and whose — a caller with own scope (a doctor) sees their own whatever provider they ask for (§20 note a); the
 * others see the branch, or one provider on request. The board and its statistics both start here.
 */
const boardSelection = async (q: TodayQuery, actor: Actor, scope: Scope) => {
  const branch_id = q.branch_id ?? actor.branch_id;
  const branch = await repo.findBranchWithOrganization(branch_id, actor.organization_id);
  // 047 (MVP v1.45 §6 rule 35): the member's branches only.
  if (!branch || !worksIn(branch_id)) throw notFound('errors.branch_not_found');
  const today = nowInZone(branch.organization.timezone).date;
  const date = q.date ?? today;
  const own = scope === 'own';
  return { branch_id, date, today, day: parseDate(date), own, provider_id: own ? actor.id : q.provider_id, call_mode: branch.call_mode, timezone: branch.organization.timezone };
};

const refsOf = (rows: repo.BoardRow[], date: string): TodayAppointmentRef[] =>
  rows.map((r) => ({ id: r.id, patient_id: r.patient_id, provider_id: r.provider_id, date, encounter_id: r.encounters[0]?.id ?? null }));

/** `GET /appointments/today` (MVP v1.16 §8 rule 18). */
export const todayBoard = async (q: TodayQuery, actor: Actor, scope: Scope) => {
  const { branch_id, date, today, day, own, provider_id, call_mode, timezone } = await boardSelection(q, actor, scope);

  const [rows, holiday, listed] = await Promise.all([
    repo.findForBoard(branch_id, actor.organization_id, day, provider_id),
    repo.findHolidayName(branch_id, day),
    repo.findBoardProviders(actor.organization_id, branch_id, own ? [actor.id] : undefined),
  ]);

  const extraOf = await loadFields(refsOf(rows, date), actor);
  const staffIds = [...new Set(rows.flatMap((r) => [r.checked_in_by, r.encounters[0]?.created_by]).filter((id): id is string => !!id))];
  const staff = new Map((await repo.findStaffNames(staffIds, actor.organization_id)).map((u): [string, StaffRef] => [u.id, { ...personRef(u), employee_number: u.employee_number }]));

  // The filter lists the branch's providers and anyone else with a card that day (e.g. a provider who since left).
  const providers = new Map<string, PersonRef>(listed.map((p) => [p.id, personRef(p)]));
  for (const row of rows) if (!providers.has(row.provider.id)) providers.set(row.provider.id, personRef(row.provider));

  return {
    date,
    today,
    branch_id,
    holiday: holiday ? { name: holiday } : null,
    // 041 (rule 26): how calls reach this branch's waiting room — the board chimes in `sound` and `display`.
    call_mode,
    providers: [...providers.values()],
    cards: rows.map((row) => toCard(row, extraOf(row.id), staff, timezone)),
  };
};

// ---- Statistics (MVP v1.16 §8 rule 19) -------------------------------------------------------------------------

export interface TodayStats {
  /** Every appointment of the day that still stands (all but the cancelled ones). */
  booked: number;
  /** 039 (MVP v1.35 §8 rule 22): the board's *At the desk — awaiting payment*. */
  awaiting_payment: number;
  /** The board's *Waiting* (checked in). */
  waiting: number;
  /** The board's *In chair* (in progress). */
  in_chair: number;
  /** The board's *Done* (completed). */
  done: number;
  no_show: number;
  /** The booked ones by the card's visit category (§9 rule 23). */
  new_consultations: number;
  follow_ups: number;
  /** 056 (MVP v1.56): booked sessions of an open treatment plan - neither a consultation nor a follow-up. */
  treatment_sessions: number;
}

/**
 * `GET /appointments/today/stats` — the dashboard's figures (FR-105, research R37), counted over the very rows and visit
 * categories the board shows for the same query, so the two never disagree. Nothing is cached: a check-in shows on
 * both at the next read.
 */
export const todayStats = async (q: TodayQuery, actor: Actor, scope: Scope): Promise<TodayStats> => {
  const { branch_id, date, day, provider_id } = await boardSelection(q, actor, scope);
  const rows = await repo.findForBoard(branch_id, actor.organization_id, day, provider_id);
  const extraOf = await loadFields(refsOf(rows, date), actor, ['visit_category']);

  const stats: TodayStats = { booked: 0, awaiting_payment: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0, treatment_sessions: 0 };
  for (const row of rows) {
    if (row.status === 'cancelled') continue;
    stats.booked += 1;
    if (row.status === 'awaiting_payment') stats.awaiting_payment += 1;
    else if (row.status === 'checked_in') stats.waiting += 1;
    else if (row.status === 'in_progress') stats.in_chair += 1;
    else if (row.status === 'completed') stats.done += 1;
    else if (row.status === 'no_show') stats.no_show += 1;
    const category = extraOf(row.id).visit_category;
    if (category === 'new_consultation') stats.new_consultations += 1;
    else if (category === 'follow_up') stats.follow_ups += 1;
    else if (category === 'treatment_session') stats.treatment_sessions += 1;
  }
  return stats;
};
