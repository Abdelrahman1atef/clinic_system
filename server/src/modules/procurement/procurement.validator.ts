import { body, param, query } from 'express-validator';
import { msg, optionalString, requiredString, uuidParam } from '../../shared/validation';

/** 079 WP-18 T108/T109: the field shapes. Money and quantities arrive as strings of digits and become BigInt in the service. */

const amount = (field: string) =>
  body(field).optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', field))
    .bail().matches(/^\d{1,15}$/).withMessage(msg('validation.invalid_value', field));

const quantity = (field: string) =>
  body(field).isString().withMessage(msg('validation.invalid_value', field))
    .bail().matches(/^\d{1,15}$/).withMessage(msg('validation.invalid_value', field));

const isoDate = (field: string, optional = false) =>
  (optional ? body(field).optional({ values: 'null' }) : body(field)).isISO8601().withMessage(msg('validation.invalid_value', field));

export const validateListRequests = [
  query('status').optional().isIn(['draft', 'submitted', 'quoting', 'awarded', 'converted', 'cancelled']).withMessage(msg('validation.invalid_value', 'status')),
];

export const validateRequestId = [uuidParam('id')];

export const validateCreateRequest = [
  body('currency').isString().isLength({ min: 3, max: 3 }).withMessage(msg('validation.invalid_value', 'currency')),
  isoDate('needed_by', true),
  optionalString('note', 500),
  body('lines').isArray({ min: 1 }).withMessage(msg('validation.required', 'lines')),
  body('lines.*.description').isString().trim().notEmpty().withMessage(msg('validation.required', 'description')).bail().isLength({ max: 300 }).withMessage(msg('validation.max_length', 'description', { max: 300 })),
  body('lines.*.unit').isString().trim().notEmpty().withMessage(msg('validation.required', 'unit')).bail().isLength({ max: 24 }).withMessage(msg('validation.max_length', 'unit', { max: 24 })),
  body('lines.*.catalog_item_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_value', 'catalog_item_id')),
  quantity('lines.*.quantity_milli'),
];

export const validateRecordQuote = [
  uuidParam('id'),
  body('book_id').isUUID().withMessage(msg('validation.invalid_value', 'book_id')),
  body('supplier_ref').isUUID().withMessage(msg('validation.invalid_value', 'supplier_ref')),
  requiredString('supplier_name', 200),
  body('currency').isString().isLength({ min: 3, max: 3 }).withMessage(msg('validation.invalid_value', 'currency')),
  isoDate('received_on'),
  isoDate('valid_until', true),
  amount('freight_minor'),
  amount('discount_minor'),
  optionalString('note', 500),
  body('lines').isArray({ min: 1 }).withMessage(msg('validation.required', 'lines')),
  body('lines.*.request_line_id').isUUID().withMessage(msg('validation.invalid_value', 'request_line_id')),
  quantity('lines.*.quantity_milli'),
  quantity('lines.*.unit_price_minor'),
];

export const validateOrderId = [uuidParam('id')];

export const validateApproveRevision = [
  uuidParam('id'),
  body('revision_no').isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'revision_no')).toInt(),
  body('decision').isIn(['approved', 'rejected']).withMessage(msg('validation.invalid_value', 'decision')),
  optionalString('note', 500),
];

export const validateStartRevision = [
  uuidParam('id'),
  amount('freight_minor'),
  amount('discount_minor'),
  optionalString('change_note', 500),
  body('lines').isArray({ min: 1 }).withMessage(msg('validation.required', 'lines')),
  body('lines.*.description').isString().trim().notEmpty().withMessage(msg('validation.required', 'description')).bail().isLength({ max: 300 }).withMessage(msg('validation.max_length', 'description', { max: 300 })),
  body('lines.*.unit').isString().trim().notEmpty().withMessage(msg('validation.required', 'unit')).bail().isLength({ max: 24 }).withMessage(msg('validation.max_length', 'unit', { max: 24 })),
  quantity('lines.*.quantity_milli'),
  quantity('lines.*.unit_price_minor'),
];

export const validateCompare = [uuidParam('id')];

export { param };
