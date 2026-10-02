/**
 * 021 research R10 (MVP v1.16 §8 rule 18): the Today board — a branch's appointments of one day as cards with the
 * patient (name, number, alert flags), the provider, the room, the check-in time and the visit's status and start.
 * The client groups them (Not arrived, Waiting, In chair, Done, No-show / Cancelled) and keeps the timers.
 *
 * Card fields owned by other modules (the intake flag of feature 020 now; the visit category, follow-up count and
 * coverage of Part F later) are registered here with one batch lookup per board, so this module imports none of them.
 */
import { logger } from '../../config/logger';
import { notFound } from '../../shared/errors';
import { personRef, type PersonRef } from '../../shared/person';
import { imageUrl } from '../../shared/images';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import * as repo from './appointment.repository';
import { NO_SHOW_FLAG_THRESHOLD } from './appointment.constants';
import type { Actor, Scope } from './appointment.service';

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

const loadFields = async (refs: TodayAppointmentRef[], actor: Actor) => {
  const loaded = await Promise.all(
    [...fields.values()].map(async (field): Promise<[TodayCardField, Map<string, unknown>]> => {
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

const toCard = (row: repo.BoardRow, extra: Record<string, unknown>) => {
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
    },
    patient: {
      ...personRef(row.patient),
      patient_number: row.patient.patient_number,
      alert_flags: alertFlags(row.patient),
      // 021 US18 (contracts/endpoints.md): what the pre-visit panel's patient card shows before any other read.
      photo_url: imageUrl(`/patients/${row.patient.id}/photo`, row.patient.photo_key),
      nationality: row.patient.nationality,
    },
    // 021 US18 (MVP v1.16 §8 rule 19): the treating doctor's card — photo, specialty and usual room.
    provider: {
      ...personRef(row.provider),
      photo_url: imageUrl(`/users/${row.provider.id}/avatar`, row.provider.avatar),
      specialty: row.provider.specialty,
      default_room: row.provider.default_room,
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
 * `GET /appointments/today`. A caller with own scope (a doctor) sees their own appointments whatever provider they
 * ask for (§20 note a); the others see the branch, or one provider on request.
 */
export const todayBoard = async (q: TodayQuery, actor: Actor, scope: Scope) => {
  const branch_id = q.branch_id ?? actor.branch_id;
  const branch = await repo.findBranchWithOrganization(branch_id, actor.organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  const date = q.date ?? nowInZone(branch.organization.timezone).date;
  const day = parseDate(date);
  const own = scope === 'own';

  const [rows, holiday, listed] = await Promise.all([
    repo.findForBoard(branch_id, actor.organization_id, day, own ? actor.id : q.provider_id),
    repo.findHolidayName(branch_id, day),
    repo.findBoardProviders(actor.organization_id, branch_id, own ? [actor.id] : undefined),
  ]);

  const refs = rows.map((r) => ({ id: r.id, patient_id: r.patient_id, provider_id: r.provider_id, date, encounter_id: r.encounters[0]?.id ?? null }));
  const extraOf = await loadFields(refs, actor);

  // The filter lists the branch's providers and anyone else with a card that day (e.g. a provider who since left).
  const providers = new Map<string, PersonRef>(listed.map((p) => [p.id, personRef(p)]));
  for (const row of rows) if (!providers.has(row.provider.id)) providers.set(row.provider.id, personRef(row.provider));

  return {
    date,
    branch_id,
    holiday: holiday ? { name: holiday } : null,
    providers: [...providers.values()],
    cards: rows.map((row) => toCard(row, extraOf(row.id))),
  };
};
