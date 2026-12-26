import type { Request } from 'express';
import { body, matchedData, param } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

const invalid = (field: string) => msg('validation.invalid_value', field);
const text = (field: string, max: number) => body(field).isString().withMessage(invalid(field)).bail().trim().isLength({ min: 1, max }).withMessage(invalid(field));
const optionalText = (field: string, max: number) =>
  body(field).optional({ values: 'falsy' }).isString().withMessage(invalid(field)).bail().trim().isLength({ min: 1, max }).withMessage(invalid(field));

export const validateCreateWarehouse = [
  body('branch_id').isUUID().withMessage(invalid('branch_id')),
  text('code', 40),
  text('name', 120),
  optionalText('name_ar', 120),
  body('is_default').optional().isBoolean().withMessage(invalid('is_default')),
];

export const validateUpdateWarehouse = [uuidParam('id'), optionalText('name', 120), optionalText('name_ar', 120), body('is_active').optional().isBoolean().withMessage(invalid('is_active'))];

export const validateWarehouseId = [uuidParam('id')];

export const validateCreateLocation = [uuidParam('id'), text('code', 40), text('name', 120), optionalText('name_ar', 120), body('is_default').optional().isBoolean().withMessage(invalid('is_default'))];

export const validateLocationId = [param('id').isUUID().withMessage(invalid('id'))];

export const warehouseBody = (req: Request) =>
  matchedData<{ branch_id: string; code: string; name: string; name_ar?: string; is_default?: boolean }>(req, { locations: ['body'] });

export const warehouseUpdateBody = (req: Request) => matchedData<{ name?: string; name_ar?: string; is_active?: boolean }>(req, { locations: ['body'] });

export const locationBody = (req: Request) => matchedData<{ code: string; name: string; name_ar?: string; is_default?: boolean }>(req, { locations: ['body'] });
