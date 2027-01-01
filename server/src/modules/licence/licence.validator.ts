import { body } from 'express-validator';

/**
 * The imported file, as text.
 *
 * The body carries the licence file's own text rather than a path: the browser read it from the Owner's disk, and a server that opened a path a client
 * named would be a server that reads whatever a client names. The size ceiling is generous for a licence (a few kilobytes) and small enough that the
 * route cannot be used to push a document through the audit path.
 */
export const validateImport = [
  body('text').isString().withMessage('errors.validation').notEmpty().withMessage('errors.validation').isLength({ max: 20000 }).withMessage('errors.validation'),
];
