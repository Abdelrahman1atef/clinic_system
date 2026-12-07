import { body, header, matchedData } from 'express-validator';
import type { Request } from 'express';
import { msg, uuidBody } from '../../shared/validation';

const day = (field: string) => body(field).isString().bail().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_value', field));
const minor = (field: string) => body(field).isString().bail().matches(/^(0|[1-9]\d{0,18})$/).custom((value: string) => BigInt(value) <= (1n << 63n) - 1n).withMessage(msg('validation.invalid_value', field));
const reason = body('reason').isString().bail().trim().isLength({ min: 3, max: 500 }).withMessage(msg('validation.invalid_value', 'reason'));

export const validateCompensation = [uuidBody('provider_id'), day('effective_from'), day('effective_to').optional(),
  body('effective_to').custom((value: string | undefined, { req }) => !value || value >= req.body.effective_from),
  body('component').isIn(['fixed', 'percentage']), minor('fixed_minor').optional(),
  body('rate_basis_points').optional().isInt({ min: 1, max: 10000 }).toInt(), body('basis').optional().isIn(['net_earned', 'allocated_collections']), reason,
  body().custom((_: unknown, { req }) => req.body.component === 'fixed'
    ? req.body.fixed_minor !== undefined && req.body.rate_basis_points === undefined && req.body.basis === undefined
    : req.body.fixed_minor === undefined && req.body.rate_basis_points !== undefined && req.body.basis !== undefined)];
export const compensationBody = (req: Request) => matchedData<{ provider_id: string; effective_from: string; effective_to?: string; component: 'fixed' | 'percentage';
  fixed_minor?: string; rate_basis_points?: number; basis?: 'net_earned' | 'allocated_collections'; reason: string }>(req, { locations: ['body'] });
const payrollRows = [day('period_start'), body('rows').isArray({ min: 1, max: 500 }),
  uuidBody('rows.*.provider_id'), textKey(), minor('rows.*.amount_minor'), uuidBody('rows.*.branch_id'),
  body('rows.*.component_key').isString().bail().trim().isLength({ min: 1, max: 128 })];
export const validatePayrollPreview = [...payrollRows];
export const validatePayrollImport = [...payrollRows,
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key'))];
function textKey() { return body('rows.*.component_key').isString().bail().trim().isLength({ min: 1, max: 128 }); }
export const payrollImportBody = (req: Request) => matchedData<{ period_start: string; rows: Array<{ provider_id: string; component_key: string; amount_minor: string; branch_id: string }> }>(req, { locations: ['body'] });
