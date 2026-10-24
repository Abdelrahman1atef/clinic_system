import { notFound } from '../../shared/errors';
import { personRef } from '../../shared/person';
import { nowInZone, parseDate } from '../../shared/time';
import * as repo from './appointment.repository';
import type { Actor, Scope } from './appointment.service';

export interface CallsQuery {
  branch_id?: string;
  /** `YYYY-MM-DD`; the clinic's today by default. */
  date?: string;
}

/** The newest calls a feed answers — the hall screen shows six, the boards compare the newest. */
export const CALLS_LIMIT = 20;

/**
 * `GET /appointments/calls` (041, MVP v1.40 §8 rule 26): the branch-day's calls, newest first — ticket, doctor, room, time,
 * count and caller — with the branch's call mode. It reads **no patient field**: the waiting-hall screen shows it to everyone
 * in the room. A doctor's own scope narrows it to their own patients.
 */
export const callsFeed = async (q: CallsQuery, actor: Actor, scope: Scope) => {
  const branch_id = q.branch_id ?? actor.branch_id;
  const branch = await repo.findBranchWithOrganization(branch_id, actor.organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  const date = q.date ?? nowInZone(branch.organization.timezone).date;
  const rows = await repo.findCalls(branch_id, actor.organization_id, parseDate(date), scope === 'own' ? actor.id : undefined, CALLS_LIMIT);
  return {
    call_mode: branch.call_mode,
    calls: rows.map((row) => ({
      appointment_id: row.id,
      ticket_number: row.ticket_number,
      called_at: row.called_at,
      call_count: row.call_count,
      called_by_id: row.called_by,
      provider: personRef(row.provider),
      room: row.room ? { id: row.room.id, name: row.room.name } : null,
    })),
  };
};
