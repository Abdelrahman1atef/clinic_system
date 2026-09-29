import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as holidayService from './holiday.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const actorOf = (req: Request): holidayService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): holidayService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

export const createHoliday = async (req: Request, res: Response) => {
  const holiday = await holidayService.createHoliday(req.params.branchId as string, req.body, currentUser(req).organization_id);
  return createdResponse(res, holiday, 'messages.holiday_created');
};

export const listHolidays = async (req: Request, res: Response) => {
  const { from } = matchedData(req, { locations: ['query'] }) as { from?: Date };
  const holidays = await holidayService.listHolidays(req.params.branchId as string, currentUser(req).organization_id, from);
  return successResponse(res, holidays);
};

export const deleteHoliday = async (req: Request, res: Response) => {
  const holiday = await holidayService.deleteHoliday(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, holiday, 'messages.holiday_deleted');
};

export const createHolidayRange = async (req: Request, res: Response) => {
  const holidays = await holidayService.createHolidayRange(req.params.branchId as string, req.body, actorOf(req), requestMeta(req));
  return createdResponse(res, holidays, 'messages.holidays_created', { count: holidays.length });
};

export const copyHolidays = async (req: Request, res: Response) => {
  const result = await holidayService.copyHolidays(req.params.branchId as string, req.body, actorOf(req), requestMeta(req));
  return createdResponse(res, result, 'messages.holidays_copied', { created: result.created.length, skipped: result.skipped.length });
};
