import { body } from 'express-validator';
import { msg, optionalString, requiredString, uuidParam } from '../../shared/validation';

const sortOrder = () => body('sort_order').optional({ values: 'null' }).isInt({ min: 0, max: 100000 }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt();

export const validateCreateCategory = [requiredString('name', 100), optionalString('name_ar', 100), sortOrder()];

export const validateUpdateCategory = [
  uuidParam('id'),
  body('name').optional().trim().notEmpty().withMessage(msg('validation.required', 'name')).bail().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'name', { max: 100 })),
  optionalString('name_ar', 100),
  sortOrder(),
];
