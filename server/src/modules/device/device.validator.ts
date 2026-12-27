import { body } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

/**
 * 079 WP-04 T132-01: the two bodies the exchange takes.
 *
 * The code is refused unless it is exactly the shape the host mints - eight characters, upper-cased before it is hashed - so a pasted code with a
 * space in it fails here rather than becoming a lookup miss the person cannot tell from a wrong code.
 */
export const validateJoin = [
  body('code').trim().toUpperCase().isLength({ min: 8, max: 8 }).withMessage(msg('validation.invalid_value', 'code')),
  body('name').trim().isLength({ min: 1, max: 80 }).withMessage(msg('validation.invalid_value', 'name')),
];

/** The row id from the path. A malformed id is refused here rather than reaching Prisma as a cast error the caller reads as a server fault. */
export const validateDeviceId = [uuidParam('id')];
