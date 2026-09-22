import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as holidayService from './holiday.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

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
