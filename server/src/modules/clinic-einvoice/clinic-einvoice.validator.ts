import { body, param, query } from 'express-validator';
import { enumIn, msg, optionalString, pagination, reasonText, uuidParam } from '../../shared/validation';
import { ENVIRONMENTS, INSURER_SHARE_MODES } from './clinic-einvoice.constants';

/** 063 (contracts/api.md): every write is validated; tax details are checked for format here and for completeness by the service. */
const optionalMax = (field: string, max: number) => optionalString(field, max);

/** What the QR can carry of the seller name (UTF-8 bytes; Arabic letters take two). */
export const LEGAL_NAME_MAX_BYTES = 150;

export const validateSettings = [
  body('vat_number').optional({ values: 'null' }).trim().matches(/^3\d{13}3$/).withMessage(msg('einvoicing.vat_number_format', 'vat_number')),
  optionalMax('legal_name', 200),
  // The seller name is tag 1 of the QR (at most 255 bytes, and the 700-character limit also holds the hash, the signature and the keys): 150 bytes of UTF-8 always fit.
  body('legal_name').optional({ values: 'null' }).custom((value) => Buffer.byteLength(String(value).trim(), 'utf8') <= LEGAL_NAME_MAX_BYTES).withMessage(msg('einvoicing.legal_name_too_long', 'legal_name')),
  optionalMax('legal_name_en', 200),
  body('address_building').optional({ values: 'null' }).trim().matches(/^\d{4}$/).withMessage(msg('einvoicing.building_format', 'address_building')),
  optionalMax('address_street', 200),
  optionalMax('address_district', 100),
  optionalMax('address_city', 100),
  body('address_postal').optional({ values: 'null' }).trim().matches(/^\d{5}$/).withMessage(msg('einvoicing.postal_format', 'address_postal')),
  optionalMax('cr_number', 20),
  enumIn('insurer_share_mode', INSURER_SHARE_MODES),
  enumIn('environment', ENVIRONMENTS),
];

const otp = body('otp').trim().matches(/^\d{6}$/).withMessage(msg('einvoicing.otp_format', 'otp'));

export const validateOtp = [otp];

export const validateRevoke = [body('confirm').equals('true').withMessage(msg('validation.required', 'confirm')), reasonText('reason')];

export const validateSwitch = [body('enabled').isBoolean().withMessage(msg('validation.invalid_value', 'enabled')).toBoolean()];

export const validateEmergency = [body('on').isBoolean().withMessage(msg('validation.invalid_value', 'on')).toBoolean(), reasonText('reason')];

export const validateDocumentId = [uuidParam('id')];

export const validateDocumentList = [
  ...pagination(),
  query('status').optional().isIn(['pending', 'reported', 'cleared', 'rejected']).withMessage(msg('validation.invalid_value', 'status')),
  query('kind').optional().isIn(['invoice', 'credit_note']).withMessage(msg('validation.invalid_value', 'kind')),
  query('invoice_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'invoice_id')),
  query('from').optional().isISO8601().withMessage(msg('validation.invalid_date', 'from')),
  query('to').optional().isISO8601().withMessage(msg('validation.invalid_date', 'to')),
  param('id').optional(),
];
