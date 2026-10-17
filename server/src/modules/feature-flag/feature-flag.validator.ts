import { body, param } from 'express-validator';
import { msg, reasonText, uuidParam } from '../../shared/validation';
import { FEATURE_KEYS } from '../../config/modules';

const TWO_YEARS_MS = 2 * 366 * 24 * 60 * 60 * 1000;

const keyParam = param('key')
  .isIn([...FEATURE_KEYS])
  .withMessage(msg('validation.invalid_value', 'key'));

const defaultEnabled = body('default_enabled').isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'default_enabled'));

/** `PUT /feature-flags/:key`: a global state, an optional start (PUT replaces: no start = on from now) and a reason. */
export const validateSetFlag = [
  keyParam,
  defaultEnabled,
  body('starts_at')
    .optional({ values: 'null' })
    .isISO8601()
    .withMessage(msg('validation.invalid_value', 'starts_at'))
    .bail()
    .toDate(),
  reasonText('reason', 3, 500),
];

/** `PUT /tenants/:id/features/:key`: on or off for one clinic, with a reason and an end in the next two years. */
export const validateSetOverride = [
  uuidParam('id'),
  keyParam,
  body('enabled').isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'enabled')),
  reasonText('reason', 3, 500),
  body('ends_at')
    .isISO8601()
    .withMessage(msg('validation.invalid_value', 'ends_at'))
    .bail()
    .toDate()
    .custom((value: Date) => value.getTime() > Date.now() && value.getTime() <= Date.now() + TWO_YEARS_MS)
    .withMessage(msg('validation.invalid_value', 'ends_at')),
];

export const validateRemoveOverride = [uuidParam('id'), keyParam, reasonText('reason', 3, 500)];
