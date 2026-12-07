import { body, header, matchedData, param } from 'express-validator';
import type { Request } from 'express';
import { msg, uuidBody, uuidParam } from '../../shared/validation';

const text = (field: string, max: number) => body(field).isString().bail().trim().isLength({ min: 1, max })
  .withMessage(msg('validation.invalid_value', field));
const dayField = (field: string) => body(field).isString().bail().custom((value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}).withMessage(msg('validation.invalid_value', field));
const money = (field: string, allowZero = false) => body(field).custom((value: unknown) => typeof value === 'string'
  && new RegExp(allowZero ? '^(0|[1-9]\\d{0,18})$' : '^[1-9]\\d{0,18}$').test(value)
  && BigInt(value) <= (1n << 63n) - 1n).withMessage(msg('validation.invalid_value', field));
const idempotency = header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 })
  .withMessage(msg('validation.invalid_value', 'Idempotency-Key'));
const monthField = (field: string) => body(field).isString().bail().matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  .withMessage(msg('validation.invalid_value', field));

export const validateContractSchedule = [uuidBody('branch_id'), text('name', 255), body('mode').isIn(['prepaid', 'accrual']),
  monthField('start_month'), monthField('end_month'), money('total_minor'), uuidBody('expense_account_id'),
  uuidBody('prepayment_account_id').optional(), uuidBody('funding_account_id').optional(), idempotency];
export const contractScheduleBody = (req: Request) => matchedData<{ branch_id: string; name: string; mode: 'prepaid' | 'accrual';
  start_month: string; end_month: string; total_minor: string; expense_account_id: string; prepayment_account_id?: string;
  funding_account_id?: string }>(req, { locations: ['body'] });

export const validateFixedAsset = [uuidBody('branch_id'), text('asset_number', 100), text('name', 255),
  body('location').optional().isString().bail().trim().isLength({ max: 255 }), uuidBody('asset_account_id'), uuidBody('funding_account_id'),
  money('cost_minor'), money('residual_minor', true), dayField('acquired_on'), dayField('in_service_on'),
  body('useful_months').isInt({ min: 1, max: 1200 }).withMessage(msg('validation.invalid_value', 'useful_months')), idempotency];
export const fixedAssetBody = (req: Request) => matchedData<{ branch_id: string; asset_number: string; name: string; location?: string;
  asset_account_id: string; funding_account_id: string; cost_minor: string; residual_minor: string; acquired_on: string;
  in_service_on: string; useful_months: number }>(req, { locations: ['body'] });

export const validateAssetDisposal = [uuidParam('assetId'), dayField('disposed_on'), money('proceeds_minor', true),
  uuidBody('cash_account_id'), uuidBody('gain_account_id'), uuidBody('loss_account_id'), text('reason', 500), idempotency];
export const assetDisposalBody = (req: Request) => matchedData<{ disposed_on: string; proceeds_minor: string; cash_account_id: string;
  gain_account_id: string; loss_account_id: string; reason: string }>(req, { locations: ['body'] });
