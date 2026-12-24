import { body, param, query } from 'express-validator';
import { enumIn, msg, optionalString, requiredString, uuidParam } from '../../shared/validation';
import {
  CATALOG_STATUSES, CODE_SYSTEMS, DENTAL_CONDITIONS, FINDING_KINDS, MAX_QUERY_LENGTH, MAX_SYNONYMS, MAX_SYNONYM_LENGTH, TOOTH_STATUSES,
} from './clinical-catalog.constants';

export const validateCatalogId = [uuidParam('id')];

/** The seed key of one shipped entry (`K02.1`, `local:bruxism`, `allergy.penicillin`), never a row id. */
export const validateSeedKey = [
  param('seed_key').isString().trim().isLength({ min: 1, max: 64 }).withMessage(msg('validation.invalid_value', 'seed_key')),
];

const pageAndLimit = [
  query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'limit')).toInt(),
];

export const validatePatientOptions = [
  query('kind').optional().isIn(['allergy', 'chronic_condition']).withMessage(msg('validation.invalid_value', 'kind')),
  ...pageAndLimit,
];

export const validateSearchCatalog = [
  query('q').optional().isString().trim().isLength({ max: MAX_QUERY_LENGTH }).withMessage(msg('validation.max_length', 'q', { max: MAX_QUERY_LENGTH })),
  query('kind').optional().isIn(FINDING_KINDS as string[]).withMessage(msg('validation.invalid_value', 'kind', { values: FINDING_KINDS.join(', ') })),
  query('include_inactive').optional().isBoolean().withMessage(msg('validation.invalid_value', 'include_inactive')).toBoolean(),
  query('all').optional().isBoolean().withMessage(msg('validation.invalid_value', 'all')).toBoolean(),
  query('status').optional().isIn(CATALOG_STATUSES as unknown as string[]).withMessage(msg('validation.invalid_value', 'status', { values: CATALOG_STATUSES.join(', ') })),
  ...pageAndLimit,
];

const synonyms = () =>
  body('synonyms')
    .optional({ values: 'null' })
    .isArray({ max: MAX_SYNONYMS })
    .withMessage(msg('validation.invalid_value', 'synonyms'))
    .bail()
    .custom((arr: unknown[]) => arr.every((s) => typeof s === 'string' && s.trim().length <= MAX_SYNONYM_LENGTH))
    .withMessage(msg('validation.max_length', 'synonyms', { max: MAX_SYNONYM_LENGTH }));

/** "At most one mapping" is a service rule (400 `errors.catalog_mapping_one`) — on update it depends on the stored row. */
const mappings = () => [enumIn('dental_condition', DENTAL_CONDITIONS), enumIn('tooth_status', TOOTH_STATUSES)];

export const validateCreateCatalogItem = [
  enumIn('kind', FINDING_KINDS, false),
  enumIn('code_system', CODE_SYSTEMS),
  optionalString('code', 32),
  requiredString('name', 255),
  requiredString('name_ar', 255),
  synonyms(),
  ...mappings(),
];

const optionalNonEmpty = (field: string) =>
  body(field).optional().trim().isLength({ min: 1, max: 255 }).withMessage(msg('validation.max_length', field, { max: 255 }));

export const validateUpdateCatalogItem = [
  uuidParam('id'),
  enumIn('kind', FINDING_KINDS),
  enumIn('code_system', CODE_SYSTEMS),
  optionalString('code', 32),
  optionalNonEmpty('name'),
  optionalNonEmpty('name_ar'),
  synonyms(),
  ...mappings(),
];
