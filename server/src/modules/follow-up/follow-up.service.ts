import { logger } from '../../config/logger';
import { nowInZone } from '../../shared/time';
import * as repo from './follow-up.repository';
import { followUpSources, type Actor, type FollowUpRow, type Scope } from './follow-up.sources';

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

  const filtered = (q.not_booked ? rows.filter((row) => row.booking === null) : rows).sort(byDateThenName);
  const skip = q.skip ?? 0;
  const take = q.take ?? DEFAULT_TAKE;
  return { items: filtered.slice(skip, skip + take), total: filtered.length, skip, take };
};
