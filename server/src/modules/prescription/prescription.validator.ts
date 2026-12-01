import { body } from 'express-validator';
import { enumIn, msg, optionalString, reasonText, uuidParam } from '../../shared/validation';
import { DOSE_FREQUENCIES, DOSE_UNITS, DRUG_FORMS, DRUG_ROUTES } from '../drug-catalog/drug-catalog.constants';
import {
  ACK_REASON_MAX, INDICATION_MAX, INSTRUCTIONS_MAX, MAX_DIAGNOSES, MAX_DOSE, MAX_DURATION_DAYS, MAX_ITEMS, MAX_MG_PER_KG, NOTES_MAX, PAYMENT_ROUTES,
  PRINT_LANGUAGES, PRN_REASON_MAX, QUANTITY_UNITS, REASON_MAX, REASON_MIN, SEND_CHANNELS,
} from './prescription.constants';

/**
 * 053 (MVP v1.51 §28.3): every prescription write is validated here — the shape of each line, the links, the route; the
 * service checks what needs the database (catalogue entries, the visit's diagnoses, the window, the issuer, the warnings).
 */

const itemString = (field: string, max: number) =>
  body(`items.*.${field}`).optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', field)).bail().isLength({ max }).withMessage(msg('validation.max_length', field, { max }));

const itemEnum = (field: string, values: readonly string[]) =>
  body(`items.*.${field}`).optional({ values: 'null' }).isIn([...values]).withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }));

const itemPositive = (field: string, max: number) =>
  body(`items.*.${field}`).optional({ values: 'null' }).isFloat({ gt: 0, max }).withMessage(msg('validation.out_of_range', field, { min: 0, max })).toFloat();

const ITEMS = [
  body('items').optional().isArray({ max: MAX_ITEMS }).withMessage(msg('prescription.too_many_items', 'items', { max: MAX_ITEMS })),
  body('items.*').isObject().withMessage(msg('validation.invalid_value', 'items')),
  body('items.*.drug_catalog_item_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'drug_catalog_item_id')),
  itemString('generic_name', 150),
  itemString('generic_name_ar', 150),
  itemEnum('form', DRUG_FORMS),
  itemString('strength', 60),
  itemEnum('route', DRUG_ROUTES),
  itemPositive('dose', MAX_DOSE),
  itemEnum('dose_unit', DOSE_UNITS),
  itemEnum('frequency', DOSE_FREQUENCIES),
  body('items.*.prn').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'prn')),
  itemString('prn_reason', PRN_REASON_MAX),
  body('items.*.duration_days')
    .optional({ values: 'null' })
    .isInt({ min: 1, max: MAX_DURATION_DAYS })
    .withMessage(msg('validation.out_of_range', 'duration_days', { min: 1, max: MAX_DURATION_DAYS }))
    .toInt(),
  itemPositive('quantity', MAX_DOSE),
  itemEnum('quantity_unit', QUANTITY_UNITS),
  itemString('instructions_en', INSTRUCTIONS_MAX),
  itemString('instructions_ar', INSTRUCTIONS_MAX),
  body('items.*.substitution_allowed').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'substitution_allowed')),
  itemString('indication', INDICATION_MAX),
  // Phase 1b (RX14): a child's weight dose in mg/kg.
  itemPositive('mg_per_kg', MAX_MG_PER_KG),
];

const HEADER = [
  body('diagnosis_ids').optional({ values: 'null' }).isArray({ max: MAX_DIAGNOSES }).withMessage(msg('validation.invalid_value', 'diagnosis_ids')),
  body('diagnosis_ids.*').isUUID().withMessage(msg('validation.invalid_uuid', 'diagnosis_ids')),
  enumIn('payment_route', PAYMENT_ROUTES),
  enumIn('print_language', PRINT_LANGUAGES),
  optionalString('notes', NOTES_MAX),
];

export const validateEncounterId = [uuidParam('encounterId')];
export const validatePatientId = [uuidParam('patientId')];
export const validateId = [uuidParam('id')];

/**
 * Phase 1b (RX18, RX19): a new draft comes from its lines, a set (`set_id`) or an earlier prescription (`repeat_of`) — one of
 * them only.
 */
const SOURCE = [
  body('set_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'set_id')),
  body('repeat_of').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'repeat_of')),
  body('set_id')
    .custom((_value, { req }) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const given = [b.set_id, b.repeat_of].filter((x) => x !== undefined && x !== null).length + (Array.isArray(b.items) && b.items.length > 0 ? 1 : 0);
      return given <= 1;
    })
    .withMessage(msg('prescription.one_source', 'set_id')),
];

export const validateCreate = [uuidParam('encounterId'), ...ITEMS, ...HEADER, ...SOURCE];

/** Phase 1b (RX17): the channel to send on (WhatsApp when none is named). */
export const validateSend = [uuidParam('id'), enumIn('channel', SEND_CHANNELS)];

export const validateUpdate = [
  uuidParam('id'),
  body('expected_updated_at').exists({ values: 'null' }).withMessage(msg('validation.required', 'expected_updated_at')).bail().isISO8601().withMessage(msg('validation.invalid_date', 'expected_updated_at')),
  ...ITEMS,
  ...HEADER,
];

export const validateIssue = [
  uuidParam('id'),
  ...['use_signature', 'use_stamp'].map((field) => body(field).optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', field))),
  body('acknowledged').optional({ values: 'null' }).isArray({ max: 100 }).withMessage(msg('validation.invalid_value', 'acknowledged')),
  body('acknowledged.*').isString().isLength({ max: 120 }).withMessage(msg('validation.invalid_value', 'acknowledged')),
  optionalString('ack_reason', ACK_REASON_MAX),
  body('expected_updated_at').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'expected_updated_at')),
];

/** RX8: a cancel or a correction gives its reason (3–300). */
export const validateReason = [uuidParam('id'), reasonText('reason', REASON_MIN, REASON_MAX)];
