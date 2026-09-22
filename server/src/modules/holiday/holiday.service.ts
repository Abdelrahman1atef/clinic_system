import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as holidayRepository from './holiday.repository';
import * as branchService from '../branch/branch.service';
import { HOLIDAY_FIELDS } from './holiday.constants';

/** Spec §5 Holiday: one entry per branch and date; recurring entries repeat yearly on the same day. */
export const createHoliday = async (branch_id: string, body: Record<string, unknown>, organization_id: string) => {
  await branchService.getBranch(branch_id, organization_id);
  const data = pick(body, HOLIDAY_FIELDS) as Prisma.HolidayUncheckedCreateInput;
  const date = new Date(data.date as string | Date);
  if (await holidayRepository.findByBranchAndDate(branch_id, date)) throw conflict('errors.holiday_exists');
  return holidayRepository.create({ ...data, date, branch_id });
};

export const listHolidays = async (branch_id: string, organization_id: string, from?: Date) => {
  await branchService.getBranch(branch_id, organization_id);
  return holidayRepository.findManyByBranch(branch_id, from);
};

export const deleteHoliday = async (id: string, organization_id: string) => {
  const holiday = await holidayRepository.findById(id, organization_id);
  if (!holiday) throw notFound('errors.holiday_not_found');
  return holidayRepository.remove(id);
};
