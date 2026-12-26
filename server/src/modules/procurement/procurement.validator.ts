import { body, param, query } from 'express-validator';
import { msg, optionalString, requiredString, uuidParam } from '../../shared/validation';

/** 079 WP-18 T108/T109: the field shapes. Money and quantities arrive as strings of digits and become BigInt in the service. */

const amount = (field: string) =>
  body(field).optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', field))
    .bail().matches(/^\d{1,15}$/).withMessage(msg('validation.invalid_value', field));

const quantity = (field: string) =>
  body(field).isString().withMessage(msg('validation.invalid_value', field))
    .bail().matches(/^\d{1,15}$/).withMessage(msg('validation.invalid_value', field));

/**
 * The unit a line is quoted or ordered in: trimmed, lowercased, capped to the column, and refused when empty or only
 * whitespace - an empty unit is the defect this column exists to close, so it cannot be stored as one.
 *
 * Lowercased because matching will be case-insensitive at the conversion, so 'Box' and 'box' already resolve to one unit at
 * the only moment it matters; storing them distinctly would buy nothing and would hand the clinic a false duplicate. Nothing
 * else is normalised - no plural folding, no kg/kgs aliasing, no touching inner spaces - because the vocabulary itself
 * belongs to the item register's catalog_item_units (WP-16 #748) and is not ours to guess at. The migration's backfill
 * lowercases the same way, so old and new rows cannot diverge.
 */
const unitField = (field: string) =>
  body(field).optional({ values: 'null' }).trim().toLowerCase()
    .notEmpty().withMessage(msg('validation.required', 'unit')).bail()
    .isLength({ max: 24 }).withMessage(msg('validation.max_length', 'unit', { max: 24 }));

/** The required form of the same rule, for the request and revision lines, where a line without a unit is not a line. */
const requiredUnitField = (field: string) =>
  body(field).isString().withMessage(msg('validation.invalid_value', field)).bail()
    .trim().toLowerCase()
    .notEmpty().withMessage(msg('validation.required', 'unit')).bail()
    .isLength({ max: 24 }).withMessage(msg('validation.max_length', 'unit', { max: 24 }));

const isoDate = (field: string, optional = false) =>
  (optional ? body(field).optional({ values: 'null' }) : body(field)).isISO8601().withMessage(msg('validation.invalid_value', field));

/**
 * Only the statuses a request can actually hold. `quoting` and `awarded` were offered here and written by nothing, so a filter
 * that used either of them returned an empty list that read as "no requests" rather than "no such state". A real `quoting`
 * state is a product decision; until it exists, the filter does not pretend to it.
 */
export const validateListRequests = [
  query('status').optional().isIn(['draft', 'submitted', 'converted', 'cancelled']).withMessage(msg('validation.invalid_value', 'status')),
];

/** The order statuses the lifecycle writes: draft, approved, committed (cancelled is T112's). */
export const validateListOrders = [
  query('status').optional().isIn(['draft', 'pending_approval', 'approved', 'committed', 'cancelled']).withMessage(msg('validation.invalid_value', 'status')),
];

export const validateRequestId = [uuidParam('id')];

export const validateCreateRequest = [
  body('currency').isString().isLength({ min: 3, max: 3 }).withMessage(msg('validation.invalid_value', 'currency')),
  isoDate('needed_by', true),
  optionalString('note', 500),
  body('lines').isArray({ min: 1 }).withMessage(msg('validation.required', 'lines')),
  body('lines.*.description').isString().trim().notEmpty().withMessage(msg('validation.required', 'description')).bail().isLength({ max: 300 }).withMessage(msg('validation.max_length', 'description', { max: 300 })),
  requiredUnitField('lines.*.unit'),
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
  // Optional, but when it is given it must be a real unit: the service copies the request line's unit only when the field
  // is absent, and says so in the response.
  unitField('lines.*.unit'),
];

export const validateCreateOrder = [
  uuidParam('id'),
  body('quote_id').isUUID().withMessage(msg('validation.invalid_value', 'quote_id')),
  optionalString('note', 500),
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
  requiredUnitField('lines.*.unit'),
  quantity('lines.*.quantity_milli'),
  quantity('lines.*.unit_price_minor'),
];

export const validateCompare = [uuidParam('id')];

export { param };
