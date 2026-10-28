import type { NextFunction, Request, Response } from 'express';
import { body, checkExact, query } from 'express-validator';
import { AppError } from '../../shared/errors';
import { filterErrorField, validateFilter } from '../../shared/segment-filters';
import { msg, optionalString, pagination, requiredString, uuidParam } from '../../shared/validation';
import { DESCRIPTION_MAX, NAME_MAX } from './segment.constants';
import { clinicDigits } from '../../shared/currency-context';

/**
 * 024 contracts/endpoints.md *Filter* (MVP v1.19 §14 rule 8): `filters` goes through `shared/segment-filters.ts`
 * `validateFilter` — every invalid condition is refused at once with its own field (`filters.conditions[<i>]`,
 * `filters.logic`, `filters.conditions`, `filters`) and a `segment.filter.*` key (422 `errors.validation_error`); a valid
 * filter replaces the sent one in its normalised form (trimmed, de-duplicated, `logic` upper-case), so the service only
 * ever sees a filter of the catalogue. Runs after the express-validator chains (their 422 answers first).
 *
 * `required: false` (an update): an absent `filters` is left alone.
 */
export const checkFilters = (required: boolean) => (req: Request, _res: Response, next: NextFunction) => {
  const payload = (req.body ?? {}) as Record<string, unknown>;
  if (!required && payload.filters === undefined) return next();
  const result = validateFilter(payload.filters, { moneyDigits: clinicDigits() });
  if (!result.ok) {
    return next(
      new AppError(
        422,
        'errors.validation_error',
        result.errors.map((error) => ({ field: filterErrorField(error), key: error.key, ...(error.params ? { params: error.params } : {}) }))
      )
    );
  }
  req.body = { ...payload, filters: result.filter };
  return next();
};

/** `POST /segments/preview`: `{ filters }`. */
export const validatePreview = [checkFilters(true)];

/** Rule 9: a name of 1–120 characters (trimmed) — required on create, optional on update but never emptied. */
const optionalName = () =>
  body('name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', 'name'))
    .bail()
    .isLength({ max: NAME_MAX })
    .withMessage(msg('validation.max_length', 'name', { max: NAME_MAX }));

/** `POST /segments`: `{ name, description?, filters }` (the filter is checked by `checkFilters(true)` after these). */
export const validateCreateSegment = [requiredString('name', NAME_MAX), optionalString('description', DESCRIPTION_MAX)];

/** `PUT /segments/:id`: any of `{ name, description, filters }`. */
export const validateUpdateSegment = [uuidParam('id'), optionalName(), optionalString('description', DESCRIPTION_MAX)];

/** `GET /segments`: `q` (name), `skip`, `take` (25 by default, at most 100). */
export const validateListSegments = [
  query('q').optional().isString().withMessage(msg('validation.invalid_value', 'q')).bail().trim().isLength({ max: NAME_MAX }).withMessage(msg('validation.max_length', 'q', { max: NAME_MAX })),
  ...pagination(),
];

/** `GET /segments/:id`: the patients page (`skip`, `take`). */
export const validateGetSegment = [uuidParam('id'), ...pagination()];

/** `DELETE /segments/:id`. */
export const validateSegmentId = [uuidParam('id')];

/**
 * `POST /segments/:id/export`: `{ marketing_only?: boolean }` and nothing else — a real boolean (`"true"` or null are
 * refused); any other field is refused on `body` rather than ignored.
 */
export const validateExport = [
  uuidParam('id'),
  checkExact(
    [body('marketing_only').optional().custom((value) => typeof value === 'boolean').withMessage(msg('validation.invalid_value', 'marketing_only'))],
    { locations: ['body'], message: msg('validation.unknown_fields', 'body') }
  ),
];
