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
];

export const validateCreateCatalogCategory = [
  text('name', 120),
  text('name_ar', 120),
  body('sort_order').optional().isInt({ min: 0, max: 32767 }).withMessage(invalid('sort_order')),
];

export const catalogItemBody = (req: Request) =>
  matchedData<{ sku: string; name: string; name_ar?: string; base_unit: string; category_id?: string }>(req, { locations: ['body'] });

export const catalogCategoryBody = (req: Request) =>
  matchedData<{ name: string; name_ar: string; sort_order?: number }>(req, { locations: ['body'] });

export const validateAddBarcode = [uuidParam('id'), text('barcode', 64)];

/** The scan: the code is in the query string, not the path (SEC-06 - the access log masks only the query). */
export const validateLookupBarcode = [
  query('code').isString().withMessage(invalid('code')).bail().trim().isLength({ min: 1, max: 64 }).withMessage(invalid('code')),
];

export const barcodeBody = (req: Request) => matchedData<{ barcode: string }>(req, { locations: ['body'] });

export const barcodeQuery = (req: Request) => matchedData<{ code: string }>(req, { locations: ['query'] });
