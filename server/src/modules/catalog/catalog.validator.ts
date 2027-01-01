import type { Request } from 'express';
import { body, matchedData, query } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

const invalid = (field: string) => msg('validation.invalid_value', field);
const text = (field: string, max: number) => body(field).isString().withMessage(invalid(field)).bail().trim().isLength({ min: 1, max }).withMessage(invalid(field));

export const validateCreateCatalogItem = [
  text('sku', 100),
  text('name', 255),
  body('name_ar').optional({ values: 'falsy' }).isString().withMessage(invalid('name_ar')).bail().trim().isLength({ min: 1, max: 255 }).withMessage(invalid('name_ar')),
  text('base_unit', 32),
  body('category_id').optional({ values: 'falsy' }).isUUID().withMessage(invalid('category_id')),
  // 079 WP-16 T103-02: the item's minimum remaining shelf life, in whole days. Absent or null means the item has no rule, which is the default; zero is not a
  // rule but a refusal of today's batch, and the migration's CHECK holds the column to the same boundary.
  body('min_shelf_life_days').optional({ values: 'null' }).isInt({ min: 1, max: 3650 }).toInt()
    .withMessage(invalid('min_shelf_life_days')),
];

export const validateCreateCatalogCategory = [
  text('name', 120),
  text('name_ar', 120),
  body('sort_order').optional().isInt({ min: 0, max: 32767 }).withMessage(invalid('sort_order')),
];

export const catalogItemBody = (req: Request) =>
  matchedData<{ sku: string; name: string; name_ar?: string; base_unit: string; category_id?: string; min_shelf_life_days?: number }>(req,
    { locations: ['body'] });

export const catalogCategoryBody = (req: Request) =>
  matchedData<{ name: string; name_ar: string; sort_order?: number }>(req, { locations: ['body'] });

export const validateAddBarcode = [uuidParam('id'), text('barcode', 64)];

/** The scan: the code is in the query string, not the path (SEC-06 - the access log masks only the query). */
export const validateLookupBarcode = [
  query('code').isString().withMessage(invalid('code')).bail().trim().isLength({ min: 1, max: 64 }).withMessage(invalid('code')),
];

export const barcodeBody = (req: Request) => matchedData<{ barcode: string }>(req, { locations: ['body'] });

export const barcodeQuery = (req: Request) => matchedData<{ code: string }>(req, { locations: ['query'] });

/** 079 WP-16 T099-03: a unit the clinic buys or consumes the item in. The ratio is two positive integers, kept as strings so a large one survives intact. */
const positiveInteger = (field: string, optional = false) => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'falsy' }) : chain)
    .isString()
    .withMessage(invalid(field))
    .bail()
    .matches(/^[1-9]\d{0,14}$/)
    .withMessage(invalid(field));
};

export const validateAddUnit = [
  uuidParam('id'),
  text('name', 32),
  body('name_ar').optional({ values: 'falsy' }).isString().withMessage(invalid('name_ar')).bail().trim().isLength({ min: 1, max: 32 }).withMessage(invalid('name_ar')),
  body('is_purchase').optional().isBoolean().withMessage(invalid('is_purchase')),
  body('is_consumption').optional().isBoolean().withMessage(invalid('is_consumption')),
  // A unit the clinic neither buys nor consumes is a row nothing reads; the table refuses it too.
  body().custom((_value, { req }) => {
    if (req.body.is_purchase !== true && req.body.is_consumption !== true) throw new Error('role');
    return true;
  }).withMessage(msg('validation.invalid_value', 'is_purchase')),
  positiveInteger('numerator'),
  positiveInteger('denominator', true),
];

export const unitBody = (req: Request) =>
  matchedData<{ name: string; name_ar?: string; is_purchase?: boolean; is_consumption?: boolean; numerator: string; denominator?: string }>(req, { locations: ['body'] });

/** The scan of a quantity between two of an item's units: identifiers in the query, never the path (SEC-06). */
export const validateConvertUnit = [
  query('item_id').isUUID().withMessage(msg('validation.invalid_uuid', 'item_id')),
  query('from').isString().withMessage(invalid('from')).bail().trim().isLength({ min: 1, max: 32 }).withMessage(invalid('from')),
  query('to').isString().withMessage(invalid('to')).bail().trim().isLength({ min: 1, max: 32 }).withMessage(invalid('to')),
  query('quantity_milli').isString().withMessage(invalid('quantity_milli')).bail().matches(/^-?\d{1,18}$/).withMessage(invalid('quantity_milli')),
];

export const convertQuery = (req: Request) =>
  matchedData<{ item_id: string; from: string; to: string; quantity_milli: string }>(req, { locations: ['query'] });
