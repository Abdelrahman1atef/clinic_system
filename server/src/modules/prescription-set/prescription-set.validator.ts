import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, uuidParam } from '../../shared/validation';
import { DOSE_FREQUENCIES, DOSE_UNITS, DRUG_FORMS, DRUG_ROUTES } from '../drug-catalog/drug-catalog.constants';
import { INSTRUCTIONS_MAX, MAX_DOSE, MAX_DURATION_DAYS, MAX_MG_PER_KG, PRN_REASON_MAX } from '../prescription/prescription.constants';
import { DIAGNOSIS_CODE_MAX, MAX_DIAGNOSIS_CODES, MAX_POSITION, MAX_SET_ITEMS, NAME_MAX, SET_SCOPES } from './prescription-set.constants';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): every prescription-set write is validated here — the names, the codes, each line's shape;
 * the service checks what needs the database (the catalogue entries, the owner, the personal limit).
 */

const itemString = (field: string, max: number) =>
  body(`items.*.${field}`).optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', field)).bail().isLength({ max }).withMessage(msg('validation.max_length', field, { max }));

const itemEnum = (field: string, values: readonly string[]) =>
  body(`items.*.${field}`).optional({ values: 'null' }).isIn([...values]).withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }));

const itemPositive = (field: string, max: number) =>
  body(`items.*.${field}`).optional({ values: 'null' }).isFloat({ gt: 0, max }).withMessage(msg('validation.out_of_range', field, { min: 0, max })).toFloat();

const items = (required: boolean) => [
  (required ? body('items').exists({ values: 'null' }).withMessage(msg('validation.required', 'items')).bail() : body('items').optional())
    .isArray({ min: 1, max: MAX_SET_ITEMS })
    .withMessage(msg('prescription_set.items_count', 'items', { max: MAX_SET_ITEMS })),
  body('items.*').isObject().withMessage(msg('validation.invalid_value', 'items')),
  body('items.*.drug_catalog_item_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'drug_catalog_item_id')),
  itemString('drug_seed_key', 80),
  itemString('generic_name', 150),
  itemString('generic_name_ar', 150),
  itemEnum('form', DRUG_FORMS),
  itemString('strength', 60),
  itemEnum('route', DRUG_ROUTES),
  itemPositive('dose', MAX_DOSE),
  itemEnum('dose_unit', DOSE_UNITS),
  itemEnum('frequency', DOSE_FREQUENCIES),
  body('items.*.duration_days')
    .optional({ values: 'null' })
    .isInt({ min: 1, max: MAX_DURATION_DAYS })
    .withMessage(msg('validation.out_of_range', 'duration_days', { min: 1, max: MAX_DURATION_DAYS }))
    .toInt(),
  body('items.*.prn').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'prn')),
  itemString('prn_reason', PRN_REASON_MAX),
  itemPositive('mg_per_kg', MAX_MG_PER_KG),
  itemString('instructions_en', INSTRUCTIONS_MAX),
  itemString('instructions_ar', INSTRUCTIONS_MAX),
];

const header = [
  optionalString('name', NAME_MAX),
  optionalString('name_ar', NAME_MAX),
  body('diagnosis_codes').optional({ values: 'null' }).isArray({ max: MAX_DIAGNOSIS_CODES }).withMessage(msg('validation.invalid_value', 'diagnosis_codes')),
  body('diagnosis_codes.*').isString().isLength({ min: 1, max: DIAGNOSIS_CODE_MAX }).withMessage(msg('validation.invalid_value', 'diagnosis_codes')),
  body('position').optional({ values: 'null' }).isInt({ min: 0, max: MAX_POSITION }).withMessage(msg('validation.invalid_value', 'position')).toInt(),
  body('is_active').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'is_active')),
];

export const validateList = [query('encounter_id').optional({ values: 'falsy' }).isUUID().withMessage(msg('validation.invalid_uuid', 'encounter_id'))];

export const validateCreate = [enumIn('scope', SET_SCOPES), ...header, ...items(true)];

export const validateUpdate = [uuidParam('id'), ...header, ...items(false)];

export const validateId = [uuidParam('id')];
