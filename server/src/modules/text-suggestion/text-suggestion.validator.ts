import { body, param, query } from 'express-validator';
import { enumIn, msg, requiredString, uuidParam } from '../../shared/validation';
import {
  MAX_BODY, MAX_QUERY, MAX_SORT_ORDER, MAX_TITLE, TEXT_SUGGESTION_CONTEXTS, TEXT_SUGGESTION_LANGUAGES, TEXT_SUGGESTION_SCOPES,
} from './text-suggestion.constants';

const contextQuery = (required: boolean) => {
  const chain = query('context');
  return (required ? chain : chain.optional())
    .isIn(TEXT_SUGGESTION_CONTEXTS as string[])
    .withMessage(msg('validation.invalid_value', 'context', { values: TEXT_SUGGESTION_CONTEXTS.join(', ') }));
};

/** 040 (MVP v1.36 §3 S3–S4): `GET /text-suggestions?context=&q=`. */
export const validateList = [
  contextQuery(true),
  query('q').optional().isString().trim().isLength({ max: MAX_QUERY }).withMessage(msg('validation.max_length', 'q', { max: MAX_QUERY })),
];

/** S7: `GET /text-suggestions/manage?context=`. */
export const validateManage = [contextQuery(false)];

export const validateCreate = [
  enumIn('context', TEXT_SUGGESTION_CONTEXTS, false),
  enumIn('language', TEXT_SUGGESTION_LANGUAGES, false),
  enumIn('scope', TEXT_SUGGESTION_SCOPES, false),
  requiredString('title', MAX_TITLE),
  requiredString('body', MAX_BODY),
];

/** An update may leave a field out, never empty it (`null` and blank text are refused). */
const optionalEnum = (field: string, values: readonly string[]) =>
  body(field).optional().isIn(values as string[]).withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }));

const optionalText = (field: string, max: number) =>
  body(field)
    .optional()
    .isString()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', field))
    .bail()
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));

export const validateUpdate = [
  uuidParam('id'),
  optionalEnum('context', TEXT_SUGGESTION_CONTEXTS),
  optionalEnum('language', TEXT_SUGGESTION_LANGUAGES),
  optionalText('title', MAX_TITLE),
  optionalText('body', MAX_BODY),
  body('sort_order').optional().isInt({ min: 0, max: MAX_SORT_ORDER }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt(),
  body('is_active').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'is_active')),
];

export const validateTextSuggestionId = [uuidParam('id')];

/** The seed key of one shipped sentence (`clinical_notes.03.ar`), never a row id. */
export const validateSeedKey = [
  param('seed_key').isString().trim().isLength({ min: 1, max: 80 }).withMessage(msg('validation.invalid_value', 'seed_key')),
];
