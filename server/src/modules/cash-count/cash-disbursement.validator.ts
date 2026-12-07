import { body, header, matchedData } from 'express-validator';
import type { Request } from 'express';
import { msg, reasonText, uuidBody, uuidParam } from '../../shared/validation';

const amountMinor = body('amount_minor').custom((value: unknown) => typeof value === 'string'
  && /^[1-9]\d{0,17}$/.test(value) && BigInt(value) <= (1n << 63n) - 1n)
  .withMessage(msg('validation.invalid_value', 'amount_minor'));
const idempotency = header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 })
  .withMessage(msg('validation.invalid_value', 'Idempotency-Key'));

export const validatePrepareDisbursement = [uuidBody('branch_id'), uuidBody('cashier_id'), uuidBody('account_id'), amountMinor,
  reasonText('reason', 3, 300), idempotency];
export const prepareDisbursementBody = (req: Request) => matchedData<{ branch_id: string; cashier_id: string; account_id: string;
  amount_minor: string; reason: string }>(req, { locations: ['body'] });
export const validateApproveDisbursement = [uuidParam('id')];
