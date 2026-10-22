import { body } from 'express-validator';
import { enumIn, msg, optionalString, reasonText, uuidParam } from '../../shared/validation';

/** 034 (contracts/api.md *Platform API*): the console's lifecycle inputs. */
export const validateTenantId = [uuidParam('id')];

/** US-OPS-22: an export for the Owners is asked for with a reason (kept in the platform audit, like every step-up action). */
export const validateExport = [uuidParam('id'), reasonText('reason', 3, 300)];

export const validateSchedule = [
  uuidParam('id'),
  body('scheduled_for').isISO8601({ strict: true }).withMessage(msg('validation.invalid_date', 'scheduled_for')),
  // The deletion's reason columns are VarChar(300).
  reasonText('reason', 3, 300),
];

export const validateCancel = [uuidParam('id'), reasonText('reason', 3, 300)];

export const validateDisableDomain = [uuidParam('id'), uuidParam('domainId'), reasonText('reason', 3, 500)];

export const validateDrill = [
  body('performed_on').isISO8601({ strict: true }).withMessage(msg('validation.invalid_date', 'performed_on')),
  body('duration_minutes').isInt({ min: 1, max: 10_000 }).withMessage(msg('validation.invalid_value', 'duration_minutes')).toInt(),
  enumIn('result', ['passed', 'failed'], false),
  optionalString('notes', 1000),
];
