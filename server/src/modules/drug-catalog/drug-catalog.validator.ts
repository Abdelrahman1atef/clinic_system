import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, uuidParam } from '../../shared/validation';
import { SAFETY_CLASSES } from '../../shared/prescription-safety';
import {
  CATALOG_STATUSES, DOSE_FREQUENCIES, DOSE_UNITS, DRUG_FORMS, DRUG_ROUTES, MAX_BRANDS, MAX_BRAND_LENGTH, MAX_PAGE_SIZE, PREGNANCY_ADVICE,
} from './drug-catalog.constants';

/** 053 (MVP v1.51 §28 RX13): every drug-list write is validated here; the service checks what needs the row (seeded identity). */

const decimal = (field: string, max: number, min = 0) =>
  body(field)
    .optional({ values: 'null' })
    .isFloat({ min, max })
    .withMessage(msg('validation.out_of_range', field, { min, max }))
    .toFloat();

const positive = (field: string, max: number) =>
  body(field)
    .optional({ values: 'null' })
    .isFloat({ gt: 0, max })
    .withMessage(msg('validation.out_of_range', field, { min: 0, max }))
    .toFloat();

const drugBody = (create: boolean) => [
  create
    ? body('generic_name').trim().notEmpty().withMessage(msg('validation.required', 'generic_name')).bail().isLength({ max: 150 }).withMessage(msg('validation.max_length', 'generic_name', { max: 150 }))
    : body('generic_name').optional().trim().notEmpty().withMessage(msg('validation.required', 'generic_name')).bail().isLength({ max: 150 }).withMessage(msg('validation.max_length', 'generic_name', { max: 150 })),
  optionalString('generic_name_ar', 150),
  body('brand_names').optional({ values: 'null' }).isArray({ max: MAX_BRANDS }).withMessage(msg('validation.invalid_value', 'brand_names')),
  body('brand_names.*').isString().isLength({ max: MAX_BRAND_LENGTH }).withMessage(msg('validation.max_length', 'brand_names', { max: MAX_BRAND_LENGTH })),
  enumIn('form', DRUG_FORMS, !create),
  enumIn('route', DRUG_ROUTES, !create),
  create
    ? body('strength').trim().notEmpty().withMessage(msg('validation.required', 'strength')).bail().isLength({ max: 60 }).withMessage(msg('validation.max_length', 'strength', { max: 60 }))
    : body('strength').optional().trim().notEmpty().withMessage(msg('validation.required', 'strength')).bail().isLength({ max: 60 }).withMessage(msg('validation.max_length', 'strength', { max: 60 })),
  positive('strength_mg', 9999999),
  positive('strength_per_ml', 9999999),
  optionalString('atc_code', 10),
  positive('default_dose', 999999),
  enumIn('dose_unit', DOSE_UNITS),
  enumIn('default_frequency', DOSE_FREQUENCIES),
  body('default_duration_days').optional({ values: 'null' }).isInt({ min: 1, max: 90 }).withMessage(msg('validation.out_of_range', 'default_duration_days', { min: 1, max: 90 })).toInt(),
  optionalString('default_instructions_en', 300),
  optionalString('default_instructions_ar', 300),
  positive('max_daily_mg_adult', 99999999),
  decimal('min_age_years', 120),
  positive('paed_mg_per_kg_dose_min', 999999),
  positive('paed_mg_per_kg_dose_max', 999999),
  positive('paed_max_mg_per_kg_day', 999999),
  positive('paed_max_single_mg', 999999),
  body('safety_classes').optional({ values: 'null' }).isArray({ max: SAFETY_CLASSES.length }).withMessage(msg('validation.invalid_value', 'safety_classes')),
  body('safety_classes.*').isIn([...SAFETY_CLASSES]).withMessage(msg('validation.invalid_value', 'safety_classes', { values: SAFETY_CLASSES.join(', ') })),
  enumIn('pregnancy', PREGNANCY_ADVICE),
  body('controlled').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'controlled')),
];

export const validateSearch = [
  query('q').optional().isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
  query('all').optional().isIn(['true', 'false']).withMessage(msg('validation.invalid_value', 'all')),
  query('status').optional().isIn([...CATALOG_STATUSES]).withMessage(msg('validation.invalid_value', 'status')),
  query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt(),
  query('limit').optional().isInt({ min: 1, max: MAX_PAGE_SIZE }).withMessage(msg('validation.invalid_value', 'limit')).toInt(),
];

export const validateCreate = drugBody(true);
export const validateUpdate = [uuidParam('id'), ...drugBody(false)];
export const validateId = [uuidParam('id')];
