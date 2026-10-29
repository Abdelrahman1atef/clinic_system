import { notFound } from '../../shared/errors';
import { personRef } from '../../shared/person';
import { nowInZone, parseDate } from '../../shared/time';
import * as repo from './appointment.repository';
import type { Actor, Scope } from './appointment.service';
import { worksIn } from '../branch/branch.service';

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
type CallRow = Awaited<ReturnType<typeof repo.findCalls>>[number];

const hallEntry = (row: CallRow) => ({
  appointment_id: row.id,
  ticket_number: row.ticket_number,
  called_at: row.called_at,
  call_count: row.call_count,
  provider: personRef(row.provider),
  room: row.room ? { id: row.room.id, name: row.room.name } : null,
});

export const callsFeed = async (q: CallsQuery, actor: Actor, scope: Scope) => {
  const branch_id = q.branch_id ?? actor.branch_id;
  const branch = await repo.findBranchWithOrganization(branch_id, actor.organization_id);
  // 047 (MVP v1.45 §6 rule 35): the member's branches only.
  if (!branch || !worksIn(branch_id)) throw notFound('errors.branch_not_found');
  const date = q.date ?? nowInZone(branch.organization.timezone).date;
  const rows = await repo.findCalls(branch_id, actor.organization_id, parseDate(date), scope === 'own' ? actor.id : undefined, CALLS_LIMIT);
  return { call_mode: branch.call_mode, calls: rows.map((row) => ({ ...hallEntry(row), called_by_id: row.called_by })) };
};

/**
 * 044 (MVP v1.42 §8 rule 26; audit TEN-01): the feed a hall screen's display link reads — the link's own branch and the
 * clinic's today only (the query cannot widen it), no caller, and no calls unless the branch's call mode is `display`.
 */
export const displayCallsFeed = async (display: { organization_id: string; branch_id: string }) => {
  const branch = await repo.findBranchWithOrganization(display.branch_id, display.organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  const today = nowInZone(branch.organization.timezone).date;
  const rows = branch.call_mode === 'display' ? await repo.findCalls(display.branch_id, display.organization_id, parseDate(today), undefined, CALLS_LIMIT) : [];
  return { call_mode: branch.call_mode, calls: rows.map(hallEntry) };
};
