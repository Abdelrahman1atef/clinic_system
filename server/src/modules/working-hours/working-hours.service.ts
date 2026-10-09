import type { Prisma } from '@prisma/client';
import { AppError, notFound, validationError, type FieldFailure } from '../../shared/errors';
import { pick, toMinutes } from '../../shared/validation';
import { invalidateAvailability } from '../../shared/cache';
import * as repository from './working-hours.repository';
import * as branchService from '../branch/branch.service';
import * as auditService from '../audit/audit.service';
import { WORKING_HOURS_FIELDS } from './working-hours.constants';

interface Range {
  day_of_week: number;
  start_time: string;
  end_time: string;
  break_start?: string | null;
  break_end?: string | null;
}

export interface Actor {
  id: string;
  organization_id: string;
  branch_id?: string | null;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

const hasValue = (value: string | null | undefined) => value != null && value !== '';

/** The shape rules of one range: end after start, the break a complete pair strictly inside the range. */
const checkShape = (range: Range): FieldFailure | null => {
  const start = toMinutes(range.start_time);
  const end = toMinutes(range.end_time);
  if (end <= start) return { field: 'end_time', key: 'validation.time_order' };

  const hasBreakStart = hasValue(range.break_start);
  const hasBreakEnd = hasValue(range.break_end);
  if (hasBreakStart !== hasBreakEnd) return { field: hasBreakStart ? 'break_end' : 'break_start', key: 'validation.required' };
  if (hasBreakStart && hasBreakEnd) {
    const bs = toMinutes(range.break_start as string);
    const be = toMinutes(range.break_end as string);
    if (be <= bs) return { field: 'break_end', key: 'validation.time_order' };
    if (bs < start || be > end) return { field: 'break_start', key: 'errors.break_outside_range' };
  }
  return null;
};

/**
 * Spec §5 rules 4 and 5, over an in-memory day (015 R1): every range well-formed, no two ranges overlapping
 * (touching is fine). The ranges are checked in the order given so the range being saved is reported first.
 * Returns the first failure — a field-level one so the UI can highlight the offending control — or null.
 */
export const checkDay = (ranges: Range[]): FieldFailure | null => {
  for (const range of ranges) {
    const failure = checkShape(range);
    if (failure) return failure;
  }
  const sorted = [...ranges].sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));
  for (let i = 1; i < sorted.length; i += 1) {
    if (toMinutes(sorted[i].start_time) < toMinutes(sorted[i - 1].end_time)) return { field: 'start_time', key: 'errors.hours_overlap' };
  }
  return null;
};

export const createWorkingHours = async (branch_id: string, body: Record<string, unknown>, organization_id: string) => {
  await branchService.getBranch(branch_id, organization_id);
  const data = pick(body, WORKING_HOURS_FIELDS) as Prisma.WorkingHoursUncheckedCreateInput;
  const siblings = await repository.findForDay(branch_id, data.day_of_week);
  const failure = checkDay([data as Range, ...siblings]);
  if (failure) throw validationError([failure]);
  const created = await repository.create({ ...data, branch_id });
  await invalidateAvailability(organization_id, branch_id);
  return created;
};

export const listWorkingHours = async (branch_id: string, organization_id: string) => {
  await branchService.getBranch(branch_id, organization_id);
  return repository.findManyByBranch(branch_id);
};

export const getWorkingHours = async (id: string, organization_id: string) => {
  const row = await repository.findById(id, organization_id);
  if (!row) throw notFound('errors.working_hours_not_found');
  return row;
};

type Row = NonNullable<Awaited<ReturnType<typeof repository.findById>>>;

const CHANGE_FIELDS = ['start_time', 'end_time', 'is_open', 'break_start', 'break_end'] as const;

const sameRange = (a: Row, b: Row) =>
  a.start_time === b.start_time && a.end_time === b.end_time && (a.break_start ?? null) === (b.break_start ?? null) && (a.break_end ?? null) === (b.break_end ?? null);

/**
 * 015 R1 (S006-2): the same edit on every other day of the branch whose range is identical to the original one.
 * Every affected day is checked before anything is written; one transaction updates the lot.
 */
const updateMatching = async (existing: Row, data: Prisma.WorkingHoursUncheckedUpdateInput, merged: Range, actor: Actor, meta: RequestMeta) => {
  const all = await repository.findManyByBranch(existing.branch_id);
  const others = all.filter((row) => row.id !== existing.id && sameRange(row, existing));
  const patch = { ...data };
  delete patch.day_of_week;

  const next = new Map<string, Range & { id: string }>();
  next.set(existing.id, { ...merged, id: existing.id });
  for (const row of others) {
    next.set(row.id, {
      id: row.id,
      day_of_week: row.day_of_week,
      start_time: (patch.start_time as string | undefined) ?? row.start_time,
      end_time: (patch.end_time as string | undefined) ?? row.end_time,
      break_start: patch.break_start === undefined ? row.break_start : (patch.break_start as string | null),
      break_end: patch.break_end === undefined ? row.break_end : (patch.break_end as string | null),
    });
  }

  const days = new Set([...next.values()].map((r) => r.day_of_week));
  for (const day of days) {
    const ranges = all.filter((row) => !next.has(row.id) && row.day_of_week === day) as Range[];
    const changed = [...next.values()].filter((r) => r.day_of_week === day);
    const failure = checkDay([...changed, ...ranges]);
    if (!failure) continue;
    if (day === merged.day_of_week) throw validationError([failure]);
    throw new AppError(422, failure.key, { day_of_week: day, field: failure.field });
  }

  const updates = [
    { id: existing.id, data },
    ...others.map((row) => ({ id: row.id, data: patch })),
  ];
  const [primary, ...rest] = await repository.updateMany(updates);
  for (const row of rest) {
    const before = others.find((o) => o.id === row.id) as Row;
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const field of CHANGE_FIELDS) if (before[field] !== row[field]) changes[field] = { before: before[field], after: row[field] };
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: existing.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'working_hours',
      entity_id: row.id,
      description: `apply:${existing.id}`,
      changes: Object.keys(changes).length ? changes : null,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }
  return primary;
};

export const updateWorkingHours = async (id: string, body: Record<string, unknown>, organization_id: string, actor?: Actor, meta: RequestMeta = NO_META) => {
  const existing = await getWorkingHours(id, organization_id);
  const data = pick(body, WORKING_HOURS_FIELDS) as Prisma.WorkingHoursUncheckedUpdateInput;
  const merged: Range = {
    day_of_week: (data.day_of_week as number | undefined) ?? existing.day_of_week,
    start_time: (data.start_time as string | undefined) ?? existing.start_time,
    end_time: (data.end_time as string | undefined) ?? existing.end_time,
    break_start: data.break_start === undefined ? existing.break_start : (data.break_start as string | null),
    break_end: data.break_end === undefined ? existing.break_end : (data.break_end as string | null),
  };
  const apply = actor !== undefined && (body.apply_to_matching === true || body.apply_to_matching === 'true');
  let updated: Row;
  if (apply) {
    updated = await updateMatching(existing, data, merged, actor, meta);
  } else {
    const siblings = await repository.findForDay(existing.branch_id, merged.day_of_week, id);
    const failure = checkDay([merged, ...siblings]);
    if (failure) throw validationError([failure]);
    updated = await repository.update(id, data);
  }
  await invalidateAvailability(organization_id, existing.branch_id);
  return updated;
};

export const deleteWorkingHours = async (id: string, organization_id: string) => {
  const existing = await getWorkingHours(id, organization_id);
  const removed = await repository.remove(id);
  await invalidateAvailability(organization_id, existing.branch_id);
  return removed;
};

/**
 * 015 R1 (S006-1): the open ranges of `from_day` replace whatever the target days had. One transaction; one audit
 * entry per removed and per created row (the audit middleware does not match this path).
 */
export const copyWorkingHours = async (branch_id: string, body: { from_day: number; to_days: number[] }, actor: Actor, meta: RequestMeta = NO_META) => {
  const organization_id = actor.organization_id;
  await branchService.getBranch(branch_id, organization_id);
  const { from_day, to_days } = body;
  const source = (await repository.findForDays(branch_id, [from_day])).filter((row) => row.is_open);
  if (!source.length) throw new AppError(422, 'errors.hours_copy_empty_source', [{ field: 'from_day', key: 'errors.hours_copy_empty_source' }]);

  const removed = await repository.findForDays(branch_id, to_days);
  const created = await repository.replaceDays(
    branch_id,
    to_days,
    to_days.flatMap((day) =>
      source.map((row) => ({
        branch_id,
        day_of_week: day,
        start_time: row.start_time,
        end_time: row.end_time,
        break_start: row.break_start,
        break_end: row.break_end,
        is_open: true,
      })),
    ),
  );

  const entry = (action: 'create' | 'delete', entity_id: string) => ({
    organization_id,
    branch_id,
    user_id: actor.id,
    action,
    entity_type: 'working_hours',
    entity_id,
    description: `copy:${from_day}`,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  for (const row of removed) await auditService.record(entry('delete', row.id));
  for (const row of created) await auditService.record(entry('create', row.id));

  await invalidateAvailability(actor.organization_id, branch_id);
  return repository.findManyByBranch(branch_id);
};
