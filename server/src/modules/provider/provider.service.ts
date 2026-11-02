import type { Prisma } from '@prisma/client';
import { forbidden, notFound, validationError } from '../../shared/errors';
import { contains, overlaps, toMinutes, type Interval } from '../../shared/time';
import * as providerRepository from './provider.repository';
import * as branchService from '../branch/branch.service';
import * as workingHoursRepository from '../working-hours/working-hours.repository';
import * as permissionService from '../permission/permission.service';
import { DEFAULT_SLOT_DURATION } from './provider.constants';
import * as auditService from '../audit/audit.service';

export interface ScheduleEntryInput {
  day_of_week: number;
  start_time: string;
  end_time: string;
  slot_duration?: number;
  is_available?: boolean;
}

/** A `branch_id` filter of another organisation is a 404 (tenant isolation), as for the schedule routes. */
export const listProviders = async (organization_id: string, branch_id?: string) => {
  if (branch_id) await branchService.getBranch(branch_id, organization_id);
  return providerRepository.findProviders(organization_id, branch_id);
};

export const getProvider = async (id: string, organization_id: string) => {
  const provider = await providerRepository.findProvider(id, organization_id);
  if (!provider) throw notFound('errors.provider_not_found');
  return provider;
};

export const getSchedule = async (providerId: string, branch_id: string, organization_id: string) => {
  await getProvider(providerId, organization_id);
  await branchService.getBranch(branch_id, organization_id);
  return providerRepository.findSchedule(providerId, branch_id);
};

/**
 * Spec §6 rule 6: provider schedules must fall within the branch's working hours; ranges of one
 * day must not overlap. Only admins (users:write) or the provider themselves may set it.
 */
export const setSchedule = async (
  providerId: string,
  branch_id: string,
  entries: ScheduleEntryInput[],
  actor: { id: string; organization_id: string },
  canManageUsers: boolean,
  meta: { ip_address: string | null; user_agent: string | null } = { ip_address: null, user_agent: null }
) => {
  if (!canManageUsers && actor.id !== providerId) throw forbidden();
  await getProvider(providerId, actor.organization_id);
  await branchService.getBranch(branch_id, actor.organization_id);

  const hours = await workingHoursRepository.findManyByBranch(branch_id);
  entries.forEach((entry, index) => {
    const range: Interval = { start: toMinutes(entry.start_time), end: toMinutes(entry.end_time) };
    if (range.end <= range.start) throw validationError([{ field: `entries[${index}].end_time`, key: 'validation.time_order' }]);
    const dayHours = hours.filter((h) => h.day_of_week === entry.day_of_week && h.is_open);
    const inside = dayHours.some((h) => contains({ start: toMinutes(h.start_time), end: toMinutes(h.end_time) }, range));
    if (!inside) throw validationError([{ field: `entries[${index}].start_time`, key: 'errors.schedule_outside_hours' }]);
    const clash = entries.some((other, j) => j !== index && other.day_of_week === entry.day_of_week && overlaps(range, { start: toMinutes(other.start_time), end: toMinutes(other.end_time) }));
    if (clash) throw validationError([{ field: `entries[${index}].start_time`, key: 'errors.hours_overlap' }]);
  });

  const rows: Prisma.ProviderScheduleUncheckedCreateInput[] = entries.map((e) => ({
    user_id: providerId,
    branch_id,
    day_of_week: e.day_of_week,
    start_time: e.start_time,
    end_time: e.end_time,
    slot_duration: e.slot_duration ?? DEFAULT_SLOT_DURATION,
    is_available: e.is_available ?? true,
  }));
  // B4 (audit AUDT-01): a schedule decides who can be booked when - the change is recorded, with what it replaced.
  const brief = (list: { day_of_week: number; start_time: string; end_time: string; slot_duration: number; is_available: boolean }[]) =>
    list.map((e) => ({ day_of_week: e.day_of_week, start_time: e.start_time, end_time: e.end_time, slot_duration: e.slot_duration, is_available: e.is_available }));
  const before = brief(await providerRepository.findSchedule(providerId, branch_id));
  const saved = await providerRepository.replaceSchedule(providerId, branch_id, rows);
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'provider_schedule',
    entity_id: providerId,
    description: `update provider_schedule ${providerId}`,
    changes: { schedule: { before, after: brief(rows as never) } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return saved;
};

export const canManageUsers = async (userId: string) => {
  const permissions = await permissionService.effectivePermissions(userId);
  return (permissions ?? []).some((p) => p.resource === 'users' && p.action === 'write');
};
