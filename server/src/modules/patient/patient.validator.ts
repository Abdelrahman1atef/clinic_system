import { body, query } from 'express-validator';

export const validateCreatePatient = [
  body('branch_id').isUUID().withMessage('Valid branch_id is required'),
  body('first_name').notEmpty().withMessage('First name is required'),
  body('last_name').notEmpty().withMessage('Last name is required'),
  body('phone').notEmpty().withMessage('Phone is required'),
  body('email').optional().isEmail().withMessage('Valid email is required'),
  body('date_of_birth').optional().isISO8601().toDate().withMessage('Valid date is required'),
];

export const validateUpdatePatient = [
  body('first_name').optional().notEmpty().withMessage('First name cannot be empty'),
  body('last_name').optional().notEmpty().withMessage('Last name cannot be empty'),
  body('phone').optional().notEmpty().withMessage('Phone cannot be empty'),
  body('email').optional().isEmail().withMessage('Valid email is required'),
];

export const validateSearchPatient = [
  query('q').notEmpty().withMessage('Search query is required'),
];
