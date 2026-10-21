import { param } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

/** 034 (contracts/api.md *Clinic API*): the export routes' inputs. */
export const validateExportId = [uuidParam('id')];

/** A download token: 43 URL-safe base64 characters (32 random bytes). */
export const validateToken = [param('token').isString().matches(/^[A-Za-z0-9_-]{43}$/).withMessage(msg('validation.invalid_value', 'token'))];
