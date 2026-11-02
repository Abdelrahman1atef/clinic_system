import { query } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

/** 034 (contracts/api.md *Clinic API*): the export routes' inputs. */
export const validateExportId = [uuidParam('id')];

/** A download token: 43 URL-safe base64 characters (32 random bytes). */
// D2 (audit SEC-06, C3-02): the token travels in the query string - the access log masks the query, but kept any path segment.
export const validateToken = [query('token').isString().matches(/^[A-Za-z0-9_-]{43}$/).withMessage(msg('validation.invalid_value', 'token'))];
