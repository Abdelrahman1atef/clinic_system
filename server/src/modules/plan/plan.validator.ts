import { body, query } from 'express-validator';
import { moneyBody, msg, optionalBoolean, reasonText, requiredString, uuidBody, uuidParam } from '../../shared/validation';
import { LIMIT_KEYS } from './plan.constants';

export const validatePlanId = [uuidParam('id')];

export const validateListPlans = [query('status').optional().isIn(['active', 'retired']).withMessage(msg('validation.invalid_value', 'status'))];

const limits = (required: boolean) => {
  const chain = body('limits');
  return (required ? chain : chain.optional())
    .custom((value: unknown) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      return Object.entries(value as Record<string, unknown>).every(
        ([key, v]) => (LIMIT_KEYS as readonly string[]).includes(key) && (v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER))
      );
    })
    .withMessage(msg('validation.invalid_value', 'limits'));
};

const moduleKeys = (required: boolean) => {
  const chain = body('module_keys');
  return (required ? chain : chain.optional())
    .isArray({ max: 100 })
    .withMessage(msg('validation.invalid_value', 'module_keys'))
    .bail()
    .custom((value: unknown[]) => value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 80))
    .withMessage(msg('validation.invalid_value', 'module_keys'));
};

const names = (required: boolean) => [
  required ? requiredString('name', 120) : body('name').optional().trim().isLength({ min: 1, max: 120 }).withMessage(msg('validation.invalid_value', 'name')),
  required ? requiredString('name_ar', 120) : body('name_ar').optional().trim().isLength({ min: 1, max: 120 }).withMessage(msg('validation.invalid_value', 'name_ar')),
];

const sortOrder = body('sort_order').optional().isInt({ min: 0, max: 10000 }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt();

/** `POST /plans`: the code is lower-cased so uniqueness never depends on case. */
export const validateCreatePlan = [
  body('code')
    .isString()
    .trim()
    .toLowerCase()
    .matches(/^[a-z][a-z0-9_]{1,38}[a-z0-9]$/)
    .withMessage(msg('validation.invalid_value', 'code')),
  ...names(true),
  moneyBody('price_monthly', false),
  moneyBody('price_yearly', false),
  limits(false),
  moduleKeys(true),
  optionalBoolean('is_public'),
  sortOrder,
];

/** `PATCH /plans/:id`: any field but the code, with the `updated_at` the operator read. */
export const validateUpdatePlan = [
  uuidParam('id'),
  body('code').not().exists().withMessage(msg('validation.invalid_value', 'code')),
  body('updated_at').isISO8601().withMessage(msg('validation.invalid_value', 'updated_at')).toDate(),
  ...names(false),
  moneyBody('price_monthly'),
  moneyBody('price_yearly'),
  limits(false),
  moduleKeys(false),
  optionalBoolean('is_public'),
  sortOrder,
];

/** `PUT /tenants/:id/plan`: the plan and a reason (1–500 characters). */
export const validateAssignPlan = [uuidParam('id'), uuidBody('plan_id'), reasonText('reason', 1, 500)];
