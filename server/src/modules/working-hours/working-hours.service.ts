import type { Prisma } from '@prisma/client';
import { notFound, validationError } from '../../shared/errors';
import { pick, toMinutes } from '../../shared/validation';
import * as repository from './working-hours.repository';
import * as branchService from '../branch/branch.service';
import { WORKING_HOURS_FIELDS } from './working-hours.constants';

interface Range {
  day_of_week: number;
  start_time: string;
  end_time: string;
  break_start?: string | null;
  break_end?: string | null;
}

/**
 * Spec §5 rules 4 and 5: no overlapping ranges on the same day (touching is fine) and breaks strictly
 * inside their range. Field-level failures so the UI can highlight the offending control.
 */
const assertConsistent = async (branch_id: string, range: Range, excludeId?: string) => {
  const start = toMinutes(range.start_time);
  const end = toMinutes(range.end_time);
  if (end <= start) throw validationError([{ field: 'end_time', key: 'validation.time_order' }]);

  const hasBreakStart = range.break_start != null && range.break_start !== '';
  const hasBreakEnd = range.break_end != null && range.break_end !== '';
  if (hasBreakStart !== hasBreakEnd) {
    throw validationError([{ field: hasBreakStart ? 'break_end' : 'break_start', key: 'validation.required' }]);
  }
  if (hasBreakStart && hasBreakEnd) {
    const bs = toMinutes(range.break_start as string);
    const be = toMinutes(range.break_end as string);
    if (be <= bs) throw validationError([{ field: 'break_end', key: 'validation.time_order' }]);
    if (bs < start || be > end) throw validationError([{ field: 'break_start', key: 'errors.break_outside_range' }]);
  }

  const siblings = await repository.findForDay(branch_id, range.day_of_week, excludeId);
  const overlaps = siblings.some((s) => toMinutes(s.start_time) < end && start < toMinutes(s.end_time));
  if (overlaps) throw validationError([{ field: 'start_time', key: 'errors.hours_overlap' }]);
};

export const createWorkingHours = async (branch_id: string, body: Record<string, unknown>, organization_id: string) => {
  await branchService.getBranch(branch_id, organization_id);
  const data = pick(body, WORKING_HOURS_FIELDS) as Prisma.WorkingHoursUncheckedCreateInput;
  await assertConsistent(branch_id, data as Range);
  return repository.create({ ...data, branch_id });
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

export const updateWorkingHours = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const existing = await getWorkingHours(id, organization_id);
  const data = pick(body, WORKING_HOURS_FIELDS) as Prisma.WorkingHoursUncheckedUpdateInput;
  const merged: Range = {
    day_of_week: (data.day_of_week as number | undefined) ?? existing.day_of_week,
    start_time: (data.start_time as string | undefined) ?? existing.start_time,
    end_time: (data.end_time as string | undefined) ?? existing.end_time,
    break_start: data.break_start === undefined ? existing.break_start : (data.break_start as string | null),
    break_end: data.break_end === undefined ? existing.break_end : (data.break_end as string | null),
  };
  await assertConsistent(existing.branch_id, merged, id);
  return repository.update(id, data);
};

export const deleteWorkingHours = async (id: string, organization_id: string) => {
  await getWorkingHours(id, organization_id);
  return repository.remove(id);
};
