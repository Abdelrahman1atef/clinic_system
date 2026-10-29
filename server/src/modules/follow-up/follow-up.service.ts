import { logger } from '../../config/logger';
import { nowInZone, parseDate } from '../../shared/time';
import * as repo from './follow-up.repository';
import { followUpSources, rowsOf, type Actor, type FollowUpRow, type Scope } from './follow-up.sources';
import { allowedBranchIds } from '../branch/branch.service';

/**
 * Spec §9 rule 19 (v1.15) — the read-only follow-up list. Rows come from the registered sources (020 research R7):
 * the service runs them, merges, filters *Not booked*, sorts and paginates in memory. One clinic produces at most a
 * few thousand candidates in 12 months, and merging in memory is what lets a later feature add its own rows.
 */

export type { Actor, Scope };

export interface ListQuery {
  provider_id?: string;
  not_booked?: boolean;
  older?: boolean;
  skip?: number;
  take?: number;
}

export interface FollowUpPage {
  items: FollowUpRow[];
  total: number;
  skip: number;
  take: number;
}

export const DEFAULT_TAKE = 20;

const nameOf = (row: FollowUpRow) => `${row.patient.first_name} ${row.patient.last_name}`.toLocaleLowerCase('en');

/** Follow-up date ascending, rows without a date last, then patient name. */
const byDateThenName = (a: FollowUpRow, b: FollowUpRow): number => {
  if (a.follow_up_date !== b.follow_up_date) {
    if (a.follow_up_date === null) return 1;
    if (b.follow_up_date === null) return -1;
    return a.follow_up_date < b.follow_up_date ? -1 : 1;
  }
  return nameOf(a).localeCompare(nameOf(b), 'en') || a.id.localeCompare(b.id);
};

export const list = async (q: ListQuery, actor: Actor, scope: Scope): Promise<FollowUpPage> => {
  const timezone = (await repo.findOrganizationTimezone(actor.organization_id))?.timezone ?? 'UTC';
  const query = {
    // Own scope (the Doctor): only the caller's rows, whatever provider was asked for.
    provider_id: scope === 'own' ? actor.id : q.provider_id,
    older: q.older === true,
    today: nowInZone(timezone).date,
  };

  const rows: FollowUpRow[] = [];
  for (const source of followUpSources()) {
    try {
      rows.push(...(await source.load(query, actor, scope)));
    } catch (err) {
      // One failing source must not take the whole list down.
      logger.error('Follow-up source failed', { kind: source.kind, error: (err as Error).message });
    }
  }

  // 047 (MVP v1.45 §6 rule 35): a work list — a branch-limited member keeps the rows of their branches' visits.
  const allowed = allowedBranchIds();
  const mine = allowed ? rows.filter((row) => !row.branch_id || allowed.includes(row.branch_id)) : rows;
  const filtered = (q.not_booked ? mine.filter((row) => row.booking === null) : mine).sort(byDateThenName);
  const skip = q.skip ?? 0;
  const take = q.take ?? DEFAULT_TAKE;
  // The branch only filters; the row answered keeps its documented keys (FollowUpRow).
  const items = filtered.slice(skip, skip + take).map(({ branch_id: _branch, ...row }) => row);
  return { items, total: filtered.length, skip, take };
};

/**
 * 023 (MVP v1.18 §13 rule 15 *Follow-up due*): the organisation's follow-ups dated `day` (`YYYY-MM-DD`, its local day)
 * that are still open — the list's *Not booked* rows of that day: completed visits asking for a follow-up, of active
 * patients, not done since and with no scheduled or confirmed appointment of the patient with that provider from `day`
 * on. No access check (the scheduler's lookup). Ordered by patient, then visit, so a patient's first row comes first.
 */
export const dueFollowUps = async (organization_id: string, day: string): Promise<FollowUpRow[]> => {
  const candidates = await repo.findCandidates({ organization_id, followUpDate: parseDate(day) });
  const rows = await rowsOf(organization_id, candidates, day);
  return rows.filter((row) => row.booking === null).sort((a, b) => a.patient.id.localeCompare(b.patient.id) || a.id.localeCompare(b.id));
};
