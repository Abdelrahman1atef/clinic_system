import { body, header, matchedData } from 'express-validator';
import type { Request } from 'express';
import { msg, uuidBody, uuidParam } from '../../shared/validation';

const minor = (field: string) => body(field).isString().bail().matches(/^(0|[1-9]\d{0,18})$/)
  .custom((value: string) => BigInt(value) <= (1n << 63n) - 1n).withMessage(msg('validation.invalid_value', field));
const date = body('effective_day').isString().bail().custom((value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value).withMessage(msg('validation.invalid_value', 'effective_day'));
export const validateManualEntry = [uuidBody('branch_id'), date,
  body('description').isString().bail().trim().isLength({ min: 3, max: 500 }),
  body('reason').isString().bail().trim().isLength({ min: 3, max: 500 }),
  body('lines').isArray({ min: 2, max: 20 }), uuidBody('lines.*.account_id'), minor('lines.*.debit_minor'), minor('lines.*.credit_minor'),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 })];
export const manualEntryBody = (req: Request) => matchedData<{ branch_id: string; effective_day: string; description: string; reason: string;
  lines: Array<{ account_id: string; debit_minor: string; credit_minor: string }> }>(req, { locations: ['body'] });
export const validateManualEntryId = [uuidParam('entryId')];
export const validateProcessorFee = [uuidBody('branch_id'), uuidBody('processor_account_id'), uuidBody('fee_account_id'),
  body('effective_day').isString().bail().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('amount_minor').isString().bail().matches(/^[1-9]\d{0,18}$/).custom((value: string) => BigInt(value) <= (1n << 63n) - 1n),
  body('reference').isString().bail().trim().isLength({ min: 1, max: 200}),
  body('reason').isString().bail().trim().isLength({ min: 3, max: 500}),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 })];
export const processorFeeBody = (req: Request) => matchedData<{ branch_id: string; processor_account_id: string; fee_account_id: string;
  effective_day: string; amount_minor: string; reference: string; reason: string }>(req, { locations: ['body'] });
export const manualEntryId = (req: Request) => matchedData<{ entryId: string }>(req, { locations: ['params'] }).entryId;
