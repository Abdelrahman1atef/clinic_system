import { body } from 'express-validator';
import { msg, optionalBoolean, requiredString, uuidBody, uuidParam } from '../../shared/validation';
import { BODY_ANCHORS, COVERAGE_KEYS, SLUG_PATTERN, SPECIALTY_STATUSES } from './specialty.constants';

const invalid = (field: string) => msg('validation.invalid_value', field);

const slug = body('slug').isString().trim().matches(SLUG_PATTERN).withMessage(invalid('slug'));

const named = (required: boolean) => [
  required ? requiredString('name', 120) : body('name').optional().trim().isLength({ min: 1, max: 120 }).withMessage(invalid('name')),
  required ? requiredString('name_ar', 120) : body('name_ar').optional().trim().isLength({ min: 1, max: 120 }).withMessage(invalid('name_ar')),
];

const sortOrder = body('sort_order').optional().isInt({ min: 0, max: 10000 }).withMessage(invalid('sort_order')).toInt();
const parent = body('parent_id').optional({ values: 'null' }).isUUID().withMessage(invalid('parent_id'));

const text = (field: string, max: number) =>
  body(field).optional({ values: 'null' }).isString().trim().isLength({ max }).withMessage(invalid(field));

const rating = (field: string) => body(field).optional({ values: 'null' }).isInt({ min: 0, max: 5 }).withMessage(invalid(field)).toInt();

const strings = (field: string, max: number, itemMax: number) =>
  body(field)
    .optional()
    .isArray({ max })
    .withMessage(invalid(field))
    .bail()
    .custom((value: unknown[]) => value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= itemMax))
    .withMessage(invalid(field));

/** 033 (G29): one of the explorer's anchors, or null. */
const anchor = body('anchor_key').optional({ values: 'null' }).isIn([...BODY_ANCHORS]).withMessage(invalid('anchor_key'));

const coverage = body('coverage')
  .optional()
  .isArray({ max: 30 })
  .withMessage(invalid('coverage'))
  .bail()
  .custom((value: unknown[]) =>
    value.every((c) => {
      const line = c as Record<string, unknown>;
      return (
        line && typeof line.text === 'string' && line.text.length <= 200 && typeof line.text_ar === 'string' && line.text_ar.length <= 200 && typeof line.included === 'boolean' &&
        // 033 (G28): an optional key, known when present.
        (line.key === undefined || line.key === null || (typeof line.key === 'string' && Object.hasOwn(COVERAGE_KEYS, line.key)))
      );
    })
  )
  .withMessage(invalid('coverage'));

export const validateCreateRegion = [
  slug,
  ...named(true),
  parent,
  anchor,
  sortOrder,
];

export const validateUpdateRegion = [uuidParam('id'), ...named(false), parent, anchor, sortOrder];

const specialtyFields = [
  parent,
  strings('body_region_ids', 20, 36),
  strings('module_keys', 40, 80),
  text('summary', 500),
  text('summary_ar', 500),
  coverage,
  optionalBoolean('is_featured'),
  sortOrder,
  text('notes', 1000),
  rating('fit_rating'),
  rating('market_rating'),
  rating('risk_rating'),
];

export const validateCreateSpecialty = [slug, ...named(true), ...specialtyFields];

/** `PATCH /specialties/:id`: any field but the slug and the status (the status has its own route and history). */
export const validateUpdateSpecialty = [uuidParam('id'), ...named(false), ...specialtyFields];

export const validateSpecialtyId = [uuidParam('id')];

export const validateChangeStatus = [
  uuidParam('id'),
  body('status').isIn([...SPECIALTY_STATUSES]).withMessage(invalid('status')),
  body('note').isString().trim().isLength({ min: 3, max: 500 }).withMessage(invalid('note')),
];

/** `PUT /tenants/:id/specialties`: at least one, exactly one primary (the service also checks the statuses). */
export const validateSetSpecialties = [
  uuidParam('id'),
  body('specialties').isArray({ min: 1, max: 20 }).withMessage(invalid('specialties')),
  uuidBody('specialties.*.specialty_id'),
  body('specialties.*.is_primary').isBoolean({ strict: true }).withMessage(invalid('is_primary')),
  body('specialties')
    .custom((value: { is_primary?: boolean }[]) => Array.isArray(value) && value.filter((s) => s?.is_primary === true).length === 1)
    .withMessage(invalid('specialties')),
];
