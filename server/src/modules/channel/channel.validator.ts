import { body, param } from 'express-validator';
import { msg, reasonText, uuidParam } from '../../shared/validation';

const CHANNELS = ['whatsapp', 'sms', 'email'];

const channelParam = param('channel').isIn(CHANNELS).withMessage(msg('validation.invalid_value', 'channel'));

export const validateChannelParams = [uuidParam('id'), channelParam];

/** `PUT /tenants/:id/channels/:channel`: write-only credentials; the provider-specific shape is checked by the service. */
export const validateSaveChannel = [
  uuidParam('id'),
  channelParam,
  body('provider').isIn(['meta', 'http', 'smtp']).withMessage(msg('validation.invalid_value', 'provider')),
  body('credentials').isObject().withMessage(msg('validation.invalid_value', 'credentials')),
  body('sender').optional({ values: 'null' }).isString().isLength({ max: 255 }).withMessage(msg('validation.max_length', 'sender', { max: 255 })),
  body('reply_to').optional({ values: 'null' }).isEmail().withMessage(msg('validation.invalid_email', 'reply_to')),
  body('whatsapp_business_account_id').optional({ values: 'null' }).isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'whatsapp_business_account_id', { max: 100 })),
  body('whatsapp_phone_number_id').optional({ values: 'null' }).isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'whatsapp_phone_number_id', { max: 100 })),
];

export const validateDisableChannel = [uuidParam('id'), channelParam, reasonText('reason', 1, 500)];

export const validatePlatformDefault = [
  uuidParam('id'),
  channelParam,
  body('enabled').isBoolean().withMessage(msg('validation.invalid_value', 'enabled')).toBoolean(),
  reasonText('reason', 1, 500),
];

/** `POST /communication/channels/whatsapp/connect`: what Meta's Embedded Signup hands the browser. */
export const validateConnectWhatsApp = [
  body('code').isString().isLength({ min: 1, max: 2000 }).withMessage(msg('validation.invalid_value', 'code')),
  // C3-08: Graph ids are digits - they go into Graph paths, so nothing else (`123/`, `../x`) may pass.
  body('waba_id').isString().matches(/^\d{1,30}$/).withMessage(msg('validation.invalid_value', 'waba_id')),
  body('phone_number_id').isString().matches(/^\d{1,30}$/).withMessage(msg('validation.invalid_value', 'phone_number_id')),
];
