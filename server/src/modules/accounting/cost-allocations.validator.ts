import { body, header, param, matchedData } from 'express-validator';
import type { Request } from 'express';
import { msg, uuidBody, uuidParam } from '../../shared/validation';

const weight = (field: string) => body(field).isString().bail().matches(/^[1-9]\d{0,18}$/)
  .custom((value: string) => BigInt(value) <= (1n << 63n) - 1n).withMessage(msg('validation.invalid_value', field));
export const validateCostAllocation = [uuidBody('source_line_id'), body('reason').isString().bail().trim().isLength({ min: 3, max: 500 }),
  body('lines').isArray({ min: 2, max: 100 }), body('lines.*.dimension').isIn(['branch','department','service','doctor']), uuidBody('lines.*.dimension_id'),
  weight('lines.*.weight'), header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 })];
export const costAllocationBody = (req: Request) => matchedData<{ source_line_id: string; reason: string;
  lines: Array<{ dimension: 'branch'|'department'|'service'|'doctor'; dimension_id: string; weight: string }> }>(req, { locations: ['body'] });
export const validateCostAllocationId = [uuidParam('id')];
export const costAllocationId = (req: Request) => matchedData<{ id: string }>(req, { locations: ['params'] }).id;
