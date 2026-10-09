import type { Prisma } from '@prisma/client';
import { AppError, conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { invalidateAvailability } from '../../shared/cache';
import { addDays, isoDate, nowInZone, parseDate } from '../../shared/time';
import * as holidayRepository from './holiday.repository';
import * as branchService from '../branch/branch.service';
import * as auditService from '../audit/audit.service';
import { HOLIDAY_FIELDS } from './holiday.constants';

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

/** Longest holiday range one request may create (015 R2). */
const MAX_RANGE_DAYS = 30;

const recordCreate = (actor: Actor, branch_id: string, entity_id: string, description: string, meta: RequestMeta) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: 'holiday',
    entity_id,
    description,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** Spec §5 Holiday: one entry per branch and date; recurring entries repeat yearly on the same day. */
export const createHoliday = async (branch_id: string, body: Record<string, unknown>, organization_id: string) => {
  await branchService.getBranch(branch_id, organization_id);
  const data = pick(body, HOLIDAY_FIELDS) as Prisma.HolidayUncheckedCreateInput;
  const date = new Date(data.date as string | Date);
  if (await holidayRepository.findByBranchAndDate(branch_id, date)) throw conflict('errors.holiday_exists');
  const created = await holidayRepository.create({ ...data, date, branch_id });
  await invalidateAvailability(organization_id, branch_id);
  return created;
};

export const listHolidays = async (branch_id: string, organization_id: string, from?: Date) => {
  await branchService.getBranch(branch_id, organization_id);
  return holidayRepository.findManyByBranch(branch_id, from);
};

export const deleteHoliday = async (id: string, organization_id: string) => {
  const holiday = await holidayRepository.findById(id, organization_id);
  if (!holiday) throw notFound('errors.holiday_not_found');
  const removed = await holidayRepository.remove(id);
  await invalidateAvailability(organization_id, holiday.branch_id);
  return removed;
};

/**
 * 015 R2 (S006-3): one holiday per day from `date` to `end_date` (at most 30 days on). A day that already has a
 * holiday refuses the whole range and names the dates; otherwise all rows are created in one statement.
 */
export const createHolidayRange = async (branch_id: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta = NO_META) => {
  await branchService.getBranch(branch_id, actor.organization_id);
  const data = pick(body, HOLIDAY_FIELDS) as Prisma.HolidayUncheckedCreateInput;
  const start = isoDate(new Date(data.date as string | Date));
  const end = isoDate(new Date(body.end_date as string));
  if (end < start || end > addDays(start, MAX_RANGE_DAYS)) {
    throw new AppError(422, 'errors.holiday_range_invalid', [{ field: 'end_date', key: 'errors.holiday_range_invalid' }]);
  }
  const dates: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) dates.push(day);

  const clashes = await holidayRepository.findInRange(branch_id, parseDate(start), parseDate(end));
  if (clashes.length) throw new AppError(409, 'errors.holiday_range_clash', { dates: clashes.map((h) => isoDate(h.date)) });

  const created = await holidayRepository.createManyTx(
    dates.map((day) => ({ branch_id, name: data.name, date: parseDate(day), is_recurring: data.is_recurring ?? false, notes: data.notes ?? null })),
  );
  for (const holiday of created) await recordCreate(actor, branch_id, holiday.id, 'range', meta);
  await invalidateAvailability(actor.organization_id, branch_id);
  return created;
};

/**
 * 015 R2 (S006-4b): the source branch's upcoming and recurring holidays, minus dates the target already has.
 * "Upcoming" is measured in the organisation's time zone.
 */
export const copyHolidays = async (branch_id: string, body: { source_branch_id: string }, actor: Actor, meta: RequestMeta = NO_META) => {
  const { source_branch_id } = body;
  await branchService.getBranch(branch_id, actor.organization_id);
  await branchService.getBranch(source_branch_id, actor.organization_id);
  if (source_branch_id === branch_id) throw new AppError(422, 'errors.holiday_copy_same_branch');

  const organization = await holidayRepository.findOrganizationTimezone(actor.organization_id);
  const today = nowInZone(organization?.timezone ?? 'UTC').date;
  const source = await holidayRepository.findCopyable(source_branch_id, parseDate(today));
  const existing = new Set((await holidayRepository.findDates(branch_id, source.map((h) => h.date))).map((h) => isoDate(h.date)));

  const skipped = source.filter((h) => existing.has(isoDate(h.date))).map((h) => isoDate(h.date));
  const rows = source.filter((h) => !existing.has(isoDate(h.date)));
  const created = await holidayRepository.createManyTx(
    rows.map((h) => ({ branch_id, name: h.name, date: h.date, is_recurring: h.is_recurring, notes: h.notes })),
  );
  for (const holiday of created) await recordCreate(actor, branch_id, holiday.id, `copy:${source_branch_id}`, meta);
  await invalidateAvailability(actor.organization_id, branch_id);
  return { created, skipped };
};
