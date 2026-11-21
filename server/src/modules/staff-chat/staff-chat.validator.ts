import { body, query } from 'express-validator';
import { msg, requiredString, uuidBody, uuidParam } from '../../shared/validation';

const id = uuidParam('id');
const uuid = (field: string) => uuidBody(field).customSanitizer((value: string) => value.toLowerCase());
const take = query('take').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'take')).toInt();
const enabled = body('enabled').isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'enabled'));

export const clinicSetting = [enabled];
export const memberSetting = [id, enabled];
export const list = [take, query('skip').optional().isInt({ min: 0 }).withMessage(msg('validation.invalid_value', 'skip')).toInt()];
export const open = [uuid('member_id')];
export const messages = [id, take, query('before').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'before'))];
export const send = [id, uuid('client_id'), body('body').isString().withMessage(msg('validation.invalid_value', 'body')).bail(), requiredString('body', 2000)];
export const read = [id, uuid('message_id')];
