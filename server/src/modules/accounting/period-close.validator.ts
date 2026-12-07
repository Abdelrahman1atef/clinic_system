import { body, query } from 'express-validator';
import type { Request } from 'express';
import { matchedData } from 'express-validator';
const month = (field: string) => body(field).isString().matches(/^\d{4}-(0[1-9]|1[0-2])-01$/);
export const validatePeriodMonth = [month('month_start')];
export const validatePeriodMonthQuery = [query('month_start').isString().matches(/^\d{4}-(0[1-9]|1[0-2])-01$/)];
export const validatePeriodReopen = [month('month_start'), body('reason').isString().trim().isLength({ min: 3, max: 500 })];
export function periodMonthBody(req: Request) { return matchedData<{ month_start: string }>(req, { locations: req.method === 'GET' ? ['query'] : ['body'] }); }
export function periodReopenBody(req: Request) { return matchedData<{ month_start: string; reason: string }>(req, { locations: ['body'] }); }
