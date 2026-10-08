import { body, query } from 'express-validator';
import { enumIn, msg, optionalBoolean, requiredString, uuidParam } from '../../shared/validation';
import { BODY_LIMITS, SUBJECT_LIMIT } from '../../shared/message-placeholders';
import {
  ACTIVE_FILTERS, NAME_MAX, TEMPLATE_CHANNELS, TEMPLATE_LANGUAGES, TEMPLATE_TYPES, WHATSAPP_TEMPLATE_NAME,
} from './message-template.constants';

/**
 * 023 contracts/endpoints.md *Templates*: shapes and lengths. The rules that depend on the stored template (subject for
 * e-mail, body length per channel, placeholders allowed for the type, an approved WhatsApp name only for WhatsApp, a
 * default must be active) are checked by the service on the merged template — create and update alike.
 */

const LONGEST_BODY = Math.max(...Object.values(BODY_LIMITS));

/** `type` is labelled *Template type* (`fields.type` is the audit log's *Entity type*). */
const templateType = (optional: boolean) =>
  (optional ? body('type').optional({ values: 'null' }) : body('type'))
    .isIn(TEMPLATE_TYPES as string[])
    .withMessage(msg('validation.invalid_value', 'template_type', { values: TEMPLATE_TYPES.join(', ') }));

const queryIn = (field: string, values: readonly string[]) =>
  query(field).optional().isIn(values as string[]).withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }));

export const validateListTemplates = [
  queryIn('type', TEMPLATE_TYPES),
  queryIn('channel', TEMPLATE_CHANNELS),
  queryIn('language', TEMPLATE_LANGUAGES),
  queryIn('active', ACTIVE_FILTERS),
];

export const validateTemplateId = [uuidParam('id')];

const subject = () =>
  body('subject')
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_value', 'subject'))
    .bail()
    .trim()
    .isLength({ max: SUBJECT_LIMIT })
    .withMessage(msg('validation.max_length', 'subject', { max: SUBJECT_LIMIT }));

/** Not trimmed: line breaks are part of the message. Whitespace only counts as empty. */
const templateBody = (optional: boolean) =>
  (optional ? body('body').optional({ values: 'null' }) : body('body'))
    .custom((v) => typeof v === 'string' && v.trim() !== '')
    .withMessage(msg('validation.required', 'body'))
    .bail()
    .isLength({ max: LONGEST_BODY })
    .withMessage(msg('validation.max_length', 'body', { max: LONGEST_BODY }));

/** Empty or null clears it. */
const whatsappTemplateName = () =>
  body('whatsapp_template_name')
    .optional({ values: 'falsy' })
    .isString()
    .withMessage(msg('validation.invalid_value', 'whatsapp_template_name'))
    .bail()
    .trim()
    .matches(WHATSAPP_TEMPLATE_NAME)
    .withMessage(msg('validation.invalid_value', 'whatsapp_template_name'));

const flags = () => [optionalBoolean('is_default').toBoolean(true), optionalBoolean('is_active').toBoolean(true)];

export const validateCreateTemplate = [
  requiredString('name', NAME_MAX),
  templateType(false),
  enumIn('channel', TEMPLATE_CHANNELS, false),
  enumIn('language', TEMPLATE_LANGUAGES, false),
  subject(),
  templateBody(false),
  whatsappTemplateName(),
  ...flags(),
];

export const validateUpdateTemplate = [
  uuidParam('id'),
  body('name')
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_value', 'name'))
    .bail()
    .trim()
    .isLength({ min: 1, max: NAME_MAX })
    .withMessage(msg('validation.max_length', 'name', { max: NAME_MAX })),
  templateType(true),
  enumIn('channel', TEMPLATE_CHANNELS),
  enumIn('language', TEMPLATE_LANGUAGES),
  subject(),
  templateBody(true),
  whatsappTemplateName(),
  ...flags(),
];
